require "rails_helper"

RSpec.describe "パスワード再設定 API", type: :request do
  include ActiveJob::TestHelper

  let!(:user) { create(:user, email: "a@example.com", password: "old-password") }
  let(:sent) { [] }
  let(:reply) { Net::HTTPCreated.new("1.1", "201", "Created") }

  before do
    %w[BREVO_API_KEY MAIL_FROM APP_URL].zip(%w[test-key from@example.com https://app.example/lab/]) { |k, v| stub_const("ENV", ENV.to_h.merge(k => v)) }
    # 本物のメールは送らない
    http = instance_double(Net::HTTP)
    allow(http).to receive(:request) { |r| sent << r; reply }
    allow(Net::HTTP).to receive(:start).with("api.brevo.com", 443, hash_including(use_ssl: true)).and_yield(http)
  end

  def ask(email) = perform_enqueued_jobs { post "/api/password_resets", params: { email: }, as: :json }
  def change(token, password) = patch("/api/password_resets", params: { token:, password: }, as: :json)
  def mail = JSON.parse(sent.last.body)
  def token = mail["textContent"][%r{^https://app\.example/lab/#reset/(\S+)$}, 1]

  it "メールのリンクで新しいパスワードに変えられ、古いログインは無効になる" do
    old_login = auth_headers(user)
    ask(" A@Example.com ")
    expect(response).to have_http_status(:accepted)
    expect(mail).to include("to" => [{ "email" => "a@example.com" }], "sender" => { "name" => "GTO Lab", "email" => "from@example.com" })
    expect(sent.last["api-key"]).to eq "test-key"

    change(token, "new-password")
    expect(response).to have_http_status(:ok)
    get "/api/me", headers: { "Authorization" => "Bearer #{json["token"]}" }
    expect(json.dig("user", "email")).to eq "a@example.com"

    get "/api/me", headers: old_login
    expect(response).to have_http_status(:unauthorized)
    expect(User.authenticate_by(email: user.email, password: "new-password")).to eq user
    expect(User.authenticate_by(email: user.email, password: "old-password")).to be_nil
  end

  it "登録がないアドレスでも同じ返事をし、メールは送らない" do
    ask("a@example.com")
    registered = [response.status, response.body]
    ask("nobody@example.com")
    expect([response.status, response.body]).to eq registered
    expect(sent.size).to eq 1
  end

  it "リンクは 1 回だけ、30 分以内だけ使える" do
    ask(user.email)
    first = token
    change(first, "new-password")
    change(first, "other-password")
    expect(response).to have_http_status(:unprocessable_content)
    expect(json["error"]).to include("期限")

    ask(user.email)
    travel(31.minutes) { change(token, "other-password") }
    expect(response).to have_http_status(:unprocessable_content)
    expect(user.reload.authenticate("new-password")).to be_truthy
  end

  it "短い・空のパスワードや、ログイン用のトークンでは変えられない" do
    ask(user.email)
    ["short", "", nil].each do |password|
      change(token, password)
      expect(response).to have_http_status(:unprocessable_content)
    end
    [user.generate_token_for(:api), "", nil].each do |bad|
      change(bad, "new-password")
      expect(response).to have_http_status(:unprocessable_content)
    end
    expect(user.reload.authenticate("old-password")).to be_truthy
  end

  context "メールの会社がエラーを返したとき" do
    let(:reply) { Net::HTTPBadRequest.new("1.1", "400", "Bad Request") }

    it "返事は変えず、宛先を書かずにログに残す" do
      allow(Rails.logger).to receive(:error)
      ask(user.email)
      expect(response).to have_http_status(:accepted)
      expect(Rails.logger).to have_received(:error).with(satisfy { _1.include?("400") && _1.exclude?(user.email) })
    end
  end

  it "メールの設定がなければ 503 を返し、画面にも使えないと伝える" do
    get "/api/health"
    expect(json["password_reset"]).to be true
    stub_const("ENV", ENV.to_h.except("BREVO_API_KEY"))
    ask(user.email)
    expect(response).to have_http_status(:service_unavailable)
    get "/api/health"
    expect(json["password_reset"]).to be false
  end
end
