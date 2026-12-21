require "rails_helper"

RSpec.describe "ハンド API", type: :request do
  let(:user) { create(:user) }
  let(:payload) { hand_payload }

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

  it "ログインしていないと保存できない" do
    post "/api/hands", params: payload, as: :json
    expect(response).to have_http_status(:unauthorized)
    expect(HandRecord.count).to eq 0
  end

  it "自分のハンドだけを新しい順に返す" do
    post "/api/hands", params: payload, headers: auth_headers(user), as: :json
    create(:hand_record) # 他人のハンド
    get "/api/hands", headers: auth_headers(user)
    expect(response).to have_http_status(:ok)
    expect(json.size).to eq 1
    expect(json.first["hero_cards"]).to eq "AhKd"
  end
end
