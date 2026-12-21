require "rails_helper"

RSpec.describe "ハンド・成績・復習 API", type: :request do
  let(:user) { create(:user) }
  let(:payload) do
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

  it "ハンドと判断をまとめて保存し、場面を分類する" do
    post "/api/hands", params: payload, headers: auth_headers(user), as: :json
    expect(response).to have_http_status(:created)
    expect(user.hand_records.count).to eq 1
    expect(user.decisions.pluck(:spot_type)).to contain_exactly("preflop_vs_open", "flop_first")
    expect(user.decisions.find_by(street: 0).grade).to eq "mistake"
    expect(user.decisions.find_by(street: 1).grade).to eq "close"
  end

  it "多人数のハンドを保存し、ポジションとマルチウェイの場面を記録する" do
    payload[:hand].merge!(players: 5, hero_position: "CO", cpu_cards: "QsQc 9h8h")
    payload[:hand][:decisions][0].merge!(players_in_hand: 5, position: "CO", raises_before: 1)
    payload[:hand][:decisions][1].merge!(players_in_hand: 3, position: "CO", raises_before: 0)
    post "/api/hands", params: payload, headers: auth_headers(user), as: :json
    expect(response).to have_http_status(:created)
    hand = user.hand_records.last
    expect(hand.players).to eq 5
    expect(hand.hero_position).to eq "CO"
    expect(user.decisions.order(:street).pluck(:spot_type, :position)).to eq [%w[preflop_vs_open CO], %w[flop_first_multiway CO]]
  end

  it "判断が不正ならハンドごと保存しない（トランザクション）" do
    payload[:hand][:decisions][1][:chosen_id] = "nonexistent"
    post "/api/hands", params: payload, headers: auth_headers(user), as: :json
    expect(response).to have_http_status(:unprocessable_content)
    expect(HandRecord.count).to eq 0
  end

  it "成績を集計する（他人のデータは含めない）" do
    post "/api/hands", params: payload, headers: auth_headers(user), as: :json
    other = create(:user)
    create(:decision, hand_record: create(:hand_record, user: other, net_bb: 50))

    get "/api/stats", headers: auth_headers(user)
    s = json["summary"]
    expect(s).to include("hands" => 1, "net_bb" => -3.3, "decisions" => 2, "unreviewed_mistakes" => 1)
    expect(s["avg_ev_loss"]).to be_within(0.001).of((1.3 + 0.1) / 2)
    expect(s["good_rate"]).to eq 0.5
    expect(json["spots"].first).to include("spot_type" => "preflop_vs_open", "count" => 1, "mistake_rate" => 1.0)
    expect(json["daily"].size).to eq 1
  end

  it "ミスした場面を復習し、正解すると復習済みになる" do
    post "/api/hands", params: payload, headers: auth_headers(user), as: :json
    get "/api/reviews", headers: auth_headers(user)
    expect(json.size).to eq 1
    id = json.first["id"]

    patch "/api/reviews/#{id}", params: { choice_id: "raise3x" }, headers: auth_headers(user), as: :json
    expect(json["correct"]).to be true
    get "/api/reviews", headers: auth_headers(user)
    expect(json).to be_empty
  end

  it "他人の判断は復習できない" do
    decision = create(:decision)
    patch "/api/reviews/#{decision.id}", params: { choice_id: "fold" }, headers: auth_headers(user), as: :json
    expect(response).to have_http_status(:not_found)
  end
end
