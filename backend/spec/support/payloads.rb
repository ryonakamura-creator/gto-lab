# リクエスト spec で使う、1 ハンド分の保存リクエスト（判断 2 つ: プリフロップでミス、フロップは誤差の範囲）
module PayloadHelpers
  def hand_payload
    {
      hand: {
        stack_bb: 100, net_bb: -3.3, hero_button: false, hero_cards: "AhKd", cpu_cards: "QsQc",
        board: "Ts7h2c9d4s", result: "lose", showdown: true,
        log: [{ player: 1, street: 0, amount: 200, allIn: false, action: { type: "raise", to: 250 } }],
        decisions: [
          { street: 0, board: "", hole_cards: "AhKd", hero_button: false, pot_bb: 3.5, to_call_bb: 1.5, chosen_id: "call", chosen_label: "コール",
            equity: 0.55, pot_odds: 0.3,
            options: [{ id: "fold", label: "フォールド", ev: 0, stdErr: 0 }, { id: "call", label: "コール", ev: 1.1, stdErr: 0.2 },
                      { id: "raise3x", label: "レイズ 3倍", ev: 2.4, stdErr: 0.3 }] },
          { street: 1, board: "Ts7h2c", hole_cards: "AhKd", hero_button: false, pot_bb: 5, to_call_bb: 0, chosen_id: "check", chosen_label: "チェック",
            options: [{ id: "check", label: "チェック", ev: 0.4, stdErr: 0.2 }, { id: "b33", label: "ベット 33%", ev: 0.5, stdErr: 0.2 }] }
        ]
      }
    }
  end
end

RSpec.configure { |config| config.include PayloadHelpers, type: :request }
