require "rails_helper"

RSpec.describe "利用者数 API", type: :request do
  let(:owner) { create(:user, email: "owner@example.com") }
  # 2026-12-30（水）の日本時間 12:00
  let(:noon) { Time.utc(2026, 12, 30, 3) }

  before do
    allow(ENV).to receive(:[]).and_call_original
    allow(ENV).to receive(:[]).with("OWNER_EMAIL").and_return(" Owner@example.com ")
  end

  def visit!(event, **flags) = post("/api/visits", params: { event:, **flags })

  it "日ごとの人数と、週で初めての人の合計を返す" do
    travel_to(noon - 1.day) { visit!("open", first_in_week: 1) }
    travel_to noon do
      visit!("open", first_in_week: 1)
      visit!("open", first_in_week: 0, repeater: 1)
      visit!("play", first_in_week: 1)
      2.times { visit!("drill", first_in_week: 1) }
      expect(response).to have_http_status(:no_content)

      get "/api/visits", headers: auth_headers(owner)
      expect(json["days"].size).to eq 14
      expect(json["days"].first(3)).to eq [
        { "date" => "2026-12-30", "open" => 2, "play" => 1, "drill" => 2, "repeaters" => 1 },
        { "date" => "2026-12-29", "open" => 1, "play" => 0, "drill" => 0, "repeaters" => 0 },
        { "date" => "2026-12-28", "open" => 0, "play" => 0, "drill" => 0, "repeaters" => 0 }
      ]
      # 29 日と 30 日の両方に来た人は、週では 1 人
      expect(json["weeks"].first).to eq("start" => "2026-12-28", "open" => 2, "play" => 1, "drill" => 2)
    end
  end

  it "日付は日本時間で区切る" do
    travel_to(Time.utc(2026, 12, 30, 15, 1)) { visit!("open") }
    expect(VisitCount.pluck(:day)).to eq [Date.new(2026, 12, 31)]
  end

  it "決めた種類のほかは受け付けない" do
    visit!("other")
    expect(response).to have_http_status(:unprocessable_content)
    expect(VisitCount.count).to eq 0
  end

  it "個人を見分けられるものは保存しない" do
    expect(VisitCount.column_names).to match_array %w[id day event people first_in_week repeaters]
  end

  it "運営者のほかは見られない" do
    get "/api/visits"
    expect(response).to have_http_status(:unauthorized)
    get "/api/visits", headers: auth_headers(create(:user))
    expect(response).to have_http_status(:not_found)
  end

  it "運営者かどうかは、ログインの返事で分かる。設定がなければ誰も運営者にならない" do
    get "/api/me", headers: auth_headers(owner)
    expect(json["user"]["owner"]).to be true
    allow(ENV).to receive(:[]).with("OWNER_EMAIL").and_return("")
    get "/api/me", headers: auth_headers(owner)
    expect(json["user"]["owner"]).to be false
  end
end
