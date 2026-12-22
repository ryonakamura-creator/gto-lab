# Claude の解説を、計算済みの事実（Coach::Facts）と照合する。
# LLM は「それらしい数字」を作ることがあるので、次の 3 つを機械的に確かめる。
#   1. 最善手として挙げた手が、シミュレーションの最善手と同じか
#   2. 根拠として申告した数字（figures）が、事実の値と一致するか
#   3. 文章中の「〜bb」「〜%」がすべて、事実か事実どうしの差として説明できるか
module Coach
  class Check
    # 丸めを考えて、ここまでのずれは同じ数字とみなす
    TOLERANCE = { "bb" => 0.05, "%" => 1.0 }.freeze

    def self.unit_of(raw)
      raw.to_s.downcase == "bb" ? "bb" : "%"
    end

    def initialize(facts, answer)
      @facts = facts
      @answer = answer
    end

    def problems
      best_action_problems + figure_problems + text_problems
    end

    private

    attr_reader :facts, :answer

    def best_action_problems
      id = answer["best_action_id"].to_s
      return [] if id == facts.decision.best_id

      ["最善手を「#{id}」としていますが、シミュレーションの最善手は「#{facts.decision.best_id}」です。"]
    end

    def figure_problems
      Array(answer["points"]).flat_map { |pt| Array(pt["figures"]) }.filter_map do |fig|
        fact = facts[fig["fact"].to_s]
        next "「#{fig['fact']}」という事実はありません。渡した事実のキーだけを使ってください。" unless fact

        value = fig["value"].to_f
        next if (value - fact.value).abs <= TOLERANCE[fact.unit] || (value.abs - fact.value.abs).abs <= TOLERANCE[fact.unit]

        "#{fact.key} を #{value} としていますが、正しくは #{facts.format_value(fact)} です。"
      end
    end

    def text_problems
      texts.flat_map do |text|
        text.unicode_normalize(:nfkc).scan(Facts::UNIT_PATTERN).filter_map do |num, raw_unit|
          unit = self.class.unit_of(raw_unit)
          value = num.to_f
          next if explained?(value, unit, decimals(num))

          "文中の「#{num}#{raw_unit}」は、渡した事実からは出てきません。事実の数字か、その差だけを使ってください。"
        end
      end.uniq
    end

    def texts
      [answer["verdict"], answer["tip"], *Array(answer["points"]).map { _1["text"] }].compact.map(&:to_s)
    end

    # 「55%」と書いたら 54.5〜55.5% の事実まで、「1.2bb」なら 1.15〜1.25bb まで同じとみなす
    def explained?(value, unit, decimals)
      tolerance = [TOLERANCE[unit], 0.5 * (10**-decimals) + 1e-9].max
      facts.allowed_values(unit).any? { |v| (v - value).abs <= tolerance }
    end

    def decimals(num) = num.include?(".") ? num.split(".").last.size : 0
  end
end
