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

  it "大きすぎるオールインの印を受け取り、最善から外す" do
    decision = payload[:hand][:decisions][1]
    before = decision[:options].max_by { |o| o[:ev] }[:id]
    decision[:options] += [{ id: "allin", label: "オールイン", ev: 99, stdErr: 0.1, oversized: true }]
    post "/api/hands", params: payload, headers: auth_headers(user), as: :json
    expect(response).to have_http_status(:created)
    expect(user.decisions.find_by(street: 1).best_id).to eq before
  end

  it "判断が不正ならハンドごと保存しない（トランザクション）" do
    payload[:hand][:decisions][1][:chosen_id] = "nonexistent"
    post "/api/hands", params: payload, headers: auth_headers(user), as: :json
    expect(response).to have_http_status(:unprocessable_content)
    expect(HandRecord.count).to eq 0
  end

  it "同じハンドをもう一度送っても、1 件しか保存しない" do
    payload[:hand][:client_key] = "hand-1"
    2.times { post "/api/hands", params: payload, headers: auth_headers(user), as: :json }
    expect(response).to have_http_status(:ok)
    expect(json["id"]).to eq user.hand_records.sole.id
    expect(user.decisions.count).to eq 2
  end

  it "同時に 2 回届いても、1 件しか保存しない" do
    payload[:hand][:client_key] = "hand-1"
    post "/api/hands", params: payload, headers: auth_headers(user), as: :json
    # 2 回目は、1 回目の保存が終わる前に「まだない」と判断した状態から始める
    first_look = true
    allow_any_instance_of(Api::HandsController).to receive(:find_saved).and_wrap_original do |original|
      next original.call unless first_look

      first_look = false
      nil
    end
    post "/api/hands", params: payload, headers: auth_headers(user), as: :json
    expect(response).to have_http_status(:ok)
    expect(json["id"]).to eq user.hand_records.sole.id
  end

  it "別のユーザーなら、同じ client_key でも保存できる" do
    payload[:hand][:client_key] = "hand-1"
    [user, create(:user)].each do |u|
      post "/api/hands", params: payload, headers: auth_headers(u), as: :json
      expect(response).to have_http_status(:created)
    end
  end

  %i[hole_cards hero_button pot_bb].each do |field|
    it "判断の #{field} が欠けていたら 422 を返し、保存しない" do
      payload[:hand][:decisions][0].delete(field)
      post "/api/hands", params: payload, headers: auth_headers(user), as: :json
      expect(response).to have_http_status(:unprocessable_content)
      expect(HandRecord.count).to eq 0
    end
  end

  it "カードや金額の形がおかしい判断は 422 を返す" do
    [{ hole_cards: "XxYy" }, { board: nil }, { to_call_bb: nil }, { pot_bb: 10_000_000 }].each do |bad|
      broken = hand_payload
      broken[:hand][:decisions][0].merge!(bad)
      post "/api/hands", params: broken, headers: auth_headers(user), as: :json
      expect(response).to have_http_status(:unprocessable_content), "#{bad} が通った"
    end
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
