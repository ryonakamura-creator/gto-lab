# AI コーチの精度を測る評価用タスク（本物の Claude API を呼ぶので料金がかかる。1 回あたり数十円程度）
#   ANTHROPIC_API_KEY=... bin/rails coach:eval
# 正解（最善手・EV・勝率）が分かっている場面を解説させ、
#   - 1 回目で検証に通った割合（＝プロンプトの良さ）
#   - 書き直しも含めて最終的に通った割合
#   - 入出力のトークン数と料金の目安
# を表示する。プロンプトを変えたら、このタスクで前後を比べる。
namespace :coach do
  # [ストリート, 手札, ボード, ポジション, 人数, ポット, コール額, 勝率, 必要勝率, 選んだ手, 選択肢 [id, 名前, EV]]
  eval_spots = [
    [0, "AhKd", "", "BTN", 6, 1.5, 1.0, nil, nil, "fold", [["fold", "フォールド", 0], ["call", "コール 1bb", -0.1], ["raise", "レイズ 2.5bb", 1.4]]],
    [0, "7c2d", "", "UTG", 6, 1.5, 1.0, nil, nil, "raise", [["fold", "フォールド", 0], ["call", "コール 1bb", -0.9], ["raise", "レイズ 2.5bb", -1.6]]],
    [0, "9s9h", "", "BB", 2, 6.0, 2.0, 0.52, 0.25, "fold", [["fold", "フォールド", 0], ["call", "コール 2bb", 1.3], ["raise", "レイズ 9bb", 0.8]]],
    [1, "AsQs", "Ks7s2d", "BTN", 2, 5.5, 0, 0.47, nil, "check", [["check", "チェック", 1.6], ["b33", "ベット 33%", 2.1], ["b75", "ベット 75%", 1.9]]],
    [1, "JdTd", "As8c3h", "BB", 2, 5.5, 4.1, 0.18, 0.3, "call", [["fold", "フォールド", 0], ["call", "コール 4.1bb", -2.0], ["raise", "レイズ 12bb", -3.4]]],
    [2, "QhQd", "Jc8s4d2h", "CO", 3, 12.0, 0, 0.71, nil, "b66", [["check", "チェック", 4.2], ["b33", "ベット 33%", 5.0], ["b66", "ベット 66%", 5.6]]],
    [3, "Kc9c", "Kd8h5s3c2d", "BB", 2, 20.0, 15.0, 0.41, 0.3, "fold", [["fold", "フォールド", 0], ["call", "コール 15bb", 3.1], ["raise", "オールイン", -4.0]]],
    [3, "6h5h", "AsKd9c2s2h", "BTN", 2, 18.0, 0, 0.04, nil, "check", [["check", "チェック", 0.7], ["b75", "ベット 75%", 2.9], ["allin", "オールイン", 1.5]]]
  ].freeze

  desc "AI コーチの解説を、正解の分かっている場面で評価する（Claude API を呼ぶ）"
  task eval: :environment do
    abort "ANTHROPIC_API_KEY を設定してください" unless Coach::Explainer.available?

    explainer = Coach::Explainer.new
    hand = HandRecord.new(stack_bb: 100)
    rows = eval_spots.each_with_index.map do |(street, cards, board, pos, players, pot, to_call, eq, odds, chosen, opts), i|
      decision = Decision.new(
        hand_record: hand, street:, hole_cards: cards, board:, position: pos, hero_button: pos == "BTN",
        players_in_hand: players, pot_bb: pot, to_call_bb: to_call, equity: eq, pot_odds: odds,
        raises_before: to_call.positive? && street.zero? ? 1 : 0, chosen_id: chosen,
        options: opts.map { |id, label, ev| { "id" => id, "label" => label, "ev" => ev, "stdErr" => 0.1 } }
      )
      decision.valid? # 最善手・損失・場面の種類を計算させる
      result = explainer.call(decision)
      puts format("%2d. %-9s %-8s 試行 %d 回  %s", i + 1, result.status, cards, result.attempts, result.problems.first.to_s)
      result
    rescue Coach::Error, Anthropic::Errors::APIError => e
      puts format("%2d. error     %-8s %s", i + 1, cards, e.message)
      nil
    end

    done = rows.compact
    first_try = done.count { _1.verified? && _1.attempts == 1 }
    verified = done.count(&:verified?)
    input = done.sum { _1.usage["input_tokens"] }
    output = done.sum { _1.usage["output_tokens"] }
    usd = (input * 4.0 + output * 20.0) / 1_000_000 # Claude Opus 5.6: 入力 $4 / 出力 $20（100 万トークンあたり）
    puts
    puts "1 回目で検証に通った: #{first_try}/#{rows.size}"
    puts "最終的に検証に通った: #{verified}/#{rows.size}"
    puts format("トークン: 入力 %d / 出力 %d（約 $%.3f、1 場面あたり約 $%.4f）", input, output, usd, usd / [done.size, 1].max)
  end
end
