require "rails_helper"

RSpec.describe "認証 API", type: :request do
  it "登録するとトークンが返り、/api/me で自分の情報が取れる" do
    post "/api/signup", params: { user: { email: "new@example.com", name: "りょう", password: "password123" } }, as: :json
    expect(response).to have_http_status(:created)
    token = json["token"]

    get "/api/me", headers: { "Authorization" => "Bearer #{token}" }
    expect(json.dig("user", "email")).to eq "new@example.com"
  end

  it "不正な入力ではエラーを返す" do
    post "/api/signup", params: { user: { email: "bad", name: "", password: "x" } }, as: :json
    expect(response).to have_http_status(:unprocessable_content)
    expect(json["error"]).to be_present
  end

  it "ログインできる / パスワード違いは 401" do
    create(:user, email: "a@example.com", password: "password123")
    post "/api/login", params: { email: "a@example.com", password: "password123" }, as: :json
    expect(response).to have_http_status(:ok)
    expect(json["token"]).to be_present

    post "/api/login", params: { email: "a@example.com", password: "wrong-pass" }, as: :json
    expect(response).to have_http_status(:unauthorized)
  end

  it "トークンなしでは保護された API を使えない" do
    get "/api/stats"
    expect(response).to have_http_status(:unauthorized)
  end
end
