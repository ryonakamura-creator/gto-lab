# AI コーチに渡す「事実」。数字はすべて GTO Lab が計算済みのもので、Claude には計算させない。
# 解説の検証（Coach::Check）も同じ事実を使うので、渡した数字と照合する数字が必ず一致する。
module Coach
  class Facts
    Fact = Data.define(:key, :label, :value, :unit)

    UNIT_PATTERN = /(\d+(?:\.\d+)?)\s*(bb|%|ポイント)/i
    STREET_NAMES = %w[プリフロップ フロップ ターン リバー].freeze

    attr_reader :decision, :list

    def initialize(decision)
      @decision = decision
      @list = build
    end

    def [](key) = list.find { _1.key == key }

    def option_ids = options.map { _1["id"] }

    # 解説の文中に出てきてよい数字。事実そのものに加えて、2 つの EV の差、
    # 勝率と必要勝率の差、選択肢の名前に入っている数字（「ベット 33%」など）を認める。
    def allowed_values(unit)
      base = list.select { _1.unit == unit }.map { _1.value.abs }
      derived =
        if unit == "bb"
          options.map { _1["ev"].to_f }.combination(2).map { |a, b| (a - b).abs }
        else
          gap = equity_gap
          gap ? [gap] : []
        end
      base + derived + label_numbers(unit)
    end

    # Claude に渡す本文
    def prompt
      d = decision
      lines = []
      lines << "## 場面"
      lines << "- ストリート: #{STREET_NAMES[d.street]}"
      lines << "- 自分の手札: #{d.hole_cards}"
      lines << "- ボード: #{d.board.presence || 'なし'}"
      lines << "- ポジション: #{d.position.presence || (d.hero_button ? 'SB（ボタン）' : 'BB')}"
      lines << "- この時点で残っている人数: #{d.players_in_hand} 人"
      lines << "- 場面の種類: #{d.spot_label}"
      lines << "- プレイヤーが選んだ手: #{d.chosen_label}（id: #{d.chosen_id}）"
      lines << "- 最善の手: #{d.best_label}（id: #{d.best_id}）"
      lines << "- 判定: #{{ 'best' => '最善', 'close' => 'ほぼ最善（誤差の範囲）', 'mistake' => 'ミス' }[d.grade]}"
      lines << ""
      lines << "## 選択肢"
      options.each { |o| lines << "- #{o['label']}（id: #{o['id']}）#{excluded_note(o)}" }
      lines << ""
      lines << "## 事実（解説に使ってよい数字はこれだけ）"
      list.each { |f| lines << "- #{f.key} = #{format_value(f)}（#{f.label}）" }
      lines.join("\n")
    end

    def format_value(fact)
      fact.unit == "%" ? "#{fact.value.round(1)}%" : "#{fact.value.round(2)}#{fact.unit}"
    end

    private

    def excluded_note(option)
      return unless decision.excluded?(option)

      option["oversized"] ? "※ポットに対して大きすぎるため、EV が高くても最善の対象外" : "※一番乗りのリンプなので、EV が高くても最善の対象外（参加するならレイズが基本）"
    end

    def options = Array(decision.options)

    def build
      d = decision
      facts = [Fact.new("pot", "判断時点のポット", d.pot_bb.to_f, "bb")]
      facts << Fact.new("to_call", "コールに必要な額", d.to_call_bb.to_f, "bb") if d.to_call_bb.to_f.positive?
      stack = d.hand_record&.stack_bb
      facts << Fact.new("stack", "ハンド開始時のスタック", stack.to_f, "bb") if stack
      options.each do |o|
        facts << Fact.new("ev:#{o['id']}", "#{o['label']} の EV（この CPU 相手、シミュレーション）", o["ev"].to_f, "bb")
      end
      facts << Fact.new("ev_loss", "選んだ手と最善の手の EV の差", d.ev_loss.to_f, "bb")
      facts << Fact.new("equity", "相手の推定レンジに対する勝率", d.equity * 100, "%") if d.equity
      if d.pot_odds && d.to_call_bb.to_f.positive?
        facts << Fact.new("pot_odds", "コールが得になるのに必要な勝率", d.pot_odds * 100, "%")
      end
      facts
    end

    def equity_gap
      e = self["equity"]
      p = self["pot_odds"]
      (e.value - p.value).abs if e && p
    end

    def label_numbers(unit)
      options.flat_map do |o|
        o["label"].to_s.unicode_normalize(:nfkc).scan(UNIT_PATTERN)
                  .select { |_, u| Check.unit_of(u) == unit }.map { |n, _| n.to_f }
      end
    end
  end
end
