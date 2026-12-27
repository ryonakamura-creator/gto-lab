require "rails_helper"

RSpec.describe "成績 API", type: :request do
  let(:user) { create(:user) }

  it "成績を集計する（他人のデータは含めない）" do
    post "/api/hands", params: hand_payload, headers: auth_headers(user), as: :json
    other = create(:user)
    create(:decision, hand_record: create(:hand_record, user: other, net_bb: 50))

    get "/api/stats", headers: auth_headers(user)
    s = json["summary"]
    expect(s).to include("hands" => 1, "net_bb" => -3.3, "decisions" => 2, "due_reviews" => 1, "waiting_reviews" => 0, "next_review_on" => nil)
    expect(s["avg_ev_loss"]).to be_within(0.001).of((1.3 + 0.1) / 2)
    expect(s["good_rate"]).to eq 0.5
    expect(json["spots"].first).to include("spot_type" => "preflop_vs_open", "count" => 1, "mistake_rate" => 1.0)
    expect(json["daily"].size).to eq 1
  end

  it "まだハンドがなくても 0 を返す（0 除算しない）" do
    get "/api/stats", headers: auth_headers(user)
    expect(response).to have_http_status(:ok)
    expect(json["summary"]).to include("hands" => 0, "bb_per_100" => 0, "decisions" => 0, "avg_ev_loss" => 0.0)
    expect(json["spots"]).to eq []
  end

  it "ログインしていないと見られない" do
    get "/api/stats"
    expect(response).to have_http_status(:unauthorized)
  end
end
