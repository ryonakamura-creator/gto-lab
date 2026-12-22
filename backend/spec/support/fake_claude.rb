# Claude API の代わりに、決めた解説を順番に返すクライアント（テストで本物の API を呼ばないため）
class FakeClaude
  Block = Struct.new(:type, :id, :input, keyword_init: true)
  Usage = Struct.new(:input_tokens, :output_tokens)
  Response = Struct.new(:content, :stop_reason, :usage)

  attr_reader :requests

  def initialize(*answers, stop_reason: :tool_use)
    @answers = answers
    @stop_reason = stop_reason
    @requests = []
  end

  def beta = self
  def messages = self

  def create(**params)
    @requests << params
    answer = @answers.shift or raise "FakeClaude: 用意した回答がもうありません"
    block = Block.new(type: :tool_use, id: "toolu_#{@requests.size}", input: answer)
    Response.new([block], @stop_reason, Usage.new(1200, 300))
  end
end

module CoachAnswers
  # factories.rb の :decision（フロップでコール、最善はフォールド）に合う、正しい解説
  def good_answer(**overrides)
    {
      "verdict" => "ここはフォールドが最善です。",
      "best_action_id" => "fold",
      "points" => [
        { "text" => "コールの EV は -1.2bb で、フォールドより 1.2bb 損します。",
          "figures" => [{ "fact" => "ev:call", "value" => -1.2 }, { "fact" => "ev_loss", "value" => 1.2 }] },
        { "text" => "勝率 30% に対して、コールに必要な勝率は 40% あります。",
          "figures" => [{ "fact" => "equity", "value" => 30 }, { "fact" => "pot_odds", "value" => 40 }] }
      ],
      "tip" => "勝率が必要勝率に 10 ポイント届かないときは、素直に降りましょう。"
    }.merge(overrides.transform_keys(&:to_s))
  end
end

RSpec.configure { |config| config.include CoachAnswers }
