require "rails_helper"

RSpec.describe "復習 API", type: :request do
  let(:user) { create(:user) }

  before { post "/api/hands", params: hand_payload, headers: auth_headers(user), as: :json }

  def mistake_id
    get "/api/reviews", headers: auth_headers(user)
    json.first["id"]
  end

  it "ミスした場面を復習し、正解すると復習済みになる" do
    get "/api/reviews", headers: auth_headers(user)
    expect(json.size).to eq 1

    patch "/api/reviews/#{mistake_id}", params: { choice_id: "raise3x" }, headers: auth_headers(user), as: :json
    expect(json["correct"]).to be true
    get "/api/reviews", headers: auth_headers(user)
    expect(json).to be_empty
  end

  it "不正解なら損失を返し、正誤を記録する" do
    id = mistake_id
    patch "/api/reviews/#{id}", params: { choice_id: "fold" }, headers: auth_headers(user), as: :json
    expect(json["correct"]).to be false
    expect(json["loss"]).to eq 2.4
    expect(Decision.find(id).review_correct).to be false
  end

  it "対戦画面で「ほぼ最善」になる手（計算の誤差の範囲）は、復習でも正解にする" do
    noisy = [{ "id" => "fold", "label" => "フォールド", "ev" => 0, "stdErr" => 0 }, { "id" => "call", "label" => "コール", "ev" => 1.0, "stdErr" => 0.4 },
             { "id" => "raise", "label" => "レイズ", "ev" => 1.6, "stdErr" => 0.4 }]
    hand_record = create(:hand_record, user:)
    # 同じ手を対戦で選んでいれば「ほぼ最善」と評価される場面
    expect(create(:decision, hand_record:, options: noisy, chosen_id: "call").grade).to eq "close"

    decision = create(:decision, hand_record:, options: noisy, chosen_id: "fold")
    expect(decision.grade).to eq "mistake"
    patch "/api/reviews/#{decision.id}", params: { choice_id: "call" }, headers: auth_headers(user), as: :json
    expect(json["correct"]).to be true
    expect(json["loss"]).to eq 0.6
  end

  it "存在しない選択肢は 422 を返し、復習済みにしない" do
    id = mistake_id
    patch "/api/reviews/#{id}", params: { choice_id: "nonexistent" }, headers: auth_headers(user), as: :json
    expect(response).to have_http_status(:unprocessable_content)
    expect(Decision.find(id).reviewed_at).to be_nil
  end

  it "出題数は 1〜50 件に制限する" do
    create_list(:decision, 3, hand_record: create(:hand_record, user:), user:).each { |d| d.update!(grade: "mistake") }
    get "/api/reviews", params: { limit: 2 }, headers: auth_headers(user)
    expect(json.size).to eq 2
    get "/api/reviews", params: { limit: 0 }, headers: auth_headers(user)
    expect(json.size).to eq 1
  end

  it "他人の判断は復習できない" do
    decision = create(:decision)
    patch "/api/reviews/#{decision.id}", params: { choice_id: "fold" }, headers: auth_headers(user), as: :json
    expect(response).to have_http_status(:not_found)
  end
end
