require "rails_helper"

RSpec.describe "退会 API", type: :request do
  let(:user) { create(:user, email: "bye@example.com", password: "password123") }

  def leave(password, headers: auth_headers(user))
    post "/api/me/deletion", params: { password: }, headers:, as: :json
  end

  it "本人のアカウント・ハンド・判断をすべて消し、他人のデータは残す" do
    create_list(:decision, 2, hand_record: create(:hand_record, user:))
    other = create(:decision)
    headers = auth_headers(user)

    leave("password123", headers:)
    expect(response).to have_http_status(:no_content)
    expect(User.all).to eq [other.user]
    expect(HandRecord.all).to eq [other.hand_record]
    expect(Decision.all).to eq [other]

    get("/api/me", headers:)
    expect(response).to have_http_status(:unauthorized)
  end

  it "同じメールアドレスで、もう一度登録できる" do
    leave("password123")
    post "/api/signup", params: { user: { email: "bye@example.com", name: "u", password: "password456" } }, as: :json
    expect(response).to have_http_status(:created)
  end

  it "パスワードが違うか、なければ何も消さない（401 にするとログアウトされるので 422）" do
    create(:decision, hand_record: create(:hand_record, user:))
    ["wrong-pass", "", nil, { a: 1 }].each do |password|
      leave(password)
      expect(response).to have_http_status(:unprocessable_content)
    end
    expect(json["error"]).to include("パスワード")
    expect([User.count, HandRecord.count, Decision.count]).to eq [1, 1, 1]
  end

  it "ログインしていなければ 401" do
    leave("password123", headers: {})
    expect(response).to have_http_status(:unauthorized)
  end

  it "退会しても、AI コーチの全体の利用回数は減らない" do
    hand_record = create(:hand_record, user:)
    create(:decision, hand_record:, coached_at: 1.hour.ago)
    create(:decision, hand_record:, coached_at: 25.hours.ago)
    expect { leave("password123") }.not_to(change(CoachUsage, :recent_count).from(1))
    travel(24.hours) { expect(CoachUsage.recent_count).to eq 0 }
  end
end
