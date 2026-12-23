# 判断 1 つについて、Claude に「なぜその手が最善か」を中級者向けに解説させる。
#
# LLM は数字をもっともらしく作ってしまうことがあるので、
#   1. GTO Lab が計算済みの数字（EV・勝率・必要勝率）だけを「事実」として渡し、
#   2. 返ってきた解説を Coach::Check で事実と照合し、
#   3. 食い違えば何が違うかを伝えて 1 回だけ書き直させ、それでもだめなら画面に出さない。
module Coach
  class Explainer
    MODEL = "claude-opus-5-6"
    TOOL_NAME = "submit_coaching"
    MAX_ATTEMPTS = 2
    # 1 回の呼び出しを待つ秒数。SDK の自動再試行は使わないので、書き直しを含めても最大 2 回ぶんで終わる
    TIMEOUT_SECONDS = 60

    SYSTEM_PROMPT = <<~PROMPT.freeze
      あなたはポーカー（ノーリミット・テキサスホールデム）のコーチです。
      生徒は中級者で、GTO Lab というアプリで CPU と対戦しながら練習しています。
      ある 1 つの判断について、「なぜ最善の手がそれなのか」を日本語で解説してください。

      ルール:
      - 数字は「事実」に書かれたものだけを使ってください。勝率・EV・ポットなどを自分で計算したり推測したりしないでください。
        使ってよいのは、事実の値そのものと、2 つの EV の差、勝率と必要勝率の差だけです。
      - 文中で数字を使ったら、その数字の元になった事実を figures に必ず入れてください（キーは事実のキーをそのまま使う）。
      - EV は「この CPU を相手にしたシミュレーションの値」で、GTO の正解そのものではありません。必要なら一言触れてください。
      - 最善の手が選んだ手と同じなら、なぜそれでよいかを説明してください。違うなら、何を見落としたかを説明してください。
      - 専門用語（エクイティ、ポットオッズ、レンジなど）は使ってよいですが、初めて出すときは短く言い換えてください。
      - points は 2〜3 個、各 2 文以内。verdict と tip は 1 文。
      - 解説は #{TOOL_NAME} ツールで提出してください。
    PROMPT

    TOOL = {
      name: TOOL_NAME,
      description: "判断の解説を提出する。数字は渡された事実だけを使い、使った数字は figures に事実のキーとともに入れる。",
      strict: true,
      input_schema: {
        type: "object",
        additionalProperties: false,
        required: %w[verdict best_action_id points tip],
        properties: {
          verdict: { type: "string", description: "結論を 1 文で（例: ここはフォールドが最善です）" },
          best_action_id: { type: "string", description: "最善の手の id（選択肢の id をそのまま）" },
          points: {
            type: "array",
            description: "理由。2〜3 個",
            items: {
              type: "object",
              additionalProperties: false,
              required: %w[text figures],
              properties: {
                text: { type: "string", description: "理由を 2 文以内で" },
                figures: {
                  type: "array",
                  description: "text で使った数字と、その元の事実のキー",
                  items: {
                    type: "object",
                    additionalProperties: false,
                    required: %w[fact value],
                    properties: {
                      fact: { type: "string", description: "事実のキー（例: equity, ev:call）" },
                      value: { type: "number", description: "事実の値" }
                    }
                  }
                }
              }
            }
          },
          tip: { type: "string", description: "次に同じような場面で使える考え方を 1 文で" }
        }
      }
    }.freeze

    Result = Data.define(:status, :answer, :problems, :attempts, :usage) do
      def verified? = status == "verified"

      # DB に保存し、画面に返す形。検証に通らなかった解説の本文は出さない。
      def to_h
        { status:, answer: verified? ? answer : nil, problems:, attempts:, model: MODEL, usage: }
      end
    end

    def self.available? = ENV["ANTHROPIC_API_KEY"].present?

    def initialize(client: nil)
      @client = client || Anthropic::Client.new(timeout: TIMEOUT_SECONDS, max_retries: 0)
    end

    def call(decision)
      facts = Facts.new(decision)
      messages = [{ role: "user", content: facts.prompt }]
      usage = { "input_tokens" => 0, "output_tokens" => 0 }

      (1..MAX_ATTEMPTS).each do |attempt|
        response = request(messages)
        add_usage(usage, response)
        block = Array(response.content).find { |b| b.type == :tool_use }
        unless response.stop_reason == :tool_use && block
          raise Error, "解説を受け取れませんでした（stop_reason: #{response.stop_reason}）"
        end

        answer = JSON.parse(block.input.to_json)
        problems = Check.new(facts, answer).problems
        return Result.new(status: "verified", answer:, problems: [], attempts: attempt, usage:) if problems.empty?
        return Result.new(status: "rejected", answer:, problems:, attempts: attempt, usage:) if attempt == MAX_ATTEMPTS

        # 何が事実と違ったかを伝えて、書き直してもらう
        messages += [
          { role: "assistant", content: response.content },
          { role: "user", content: [{ type: "tool_result", tool_use_id: block.id, is_error: true, content: retry_message(problems) }] }
        ]
      end
    end

    private

    def request(messages)
      @client.beta.messages.create(
        model: MODEL,
        max_tokens: 16_000,
        output_config: { effort: "medium" },
        system_: SYSTEM_PROMPT,
        tools: [TOOL],
        tool_choice: { type: "auto" },
        messages:,
        # 安全上の理由で断られたとき、サーバー側で別のモデルに切り替えて答えさせる
        betas: ["server-side-fallback-2026-07-01"],
        fallbacks: "default"
      )
    end

    def retry_message(problems)
      "解説の数字が事実と合いませんでした。次の点を直して、もう一度 #{TOOL_NAME} で提出してください。\n" +
        problems.map { "- #{_1}" }.join("\n")
    end

    def add_usage(usage, response)
      usage["input_tokens"] += response.usage&.input_tokens.to_i
      usage["output_tokens"] += response.usage&.output_tokens.to_i
    end
  end
end
