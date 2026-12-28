require "rails_helper"

# 回数制限のテスト。テスト環境のキャッシュは何も覚えない（null_store）ので、ここだけ実際に数えるキャッシュにつなぐ。
RSpec.describe "回数制限", type: :request do
  before do
    memory = ActiveSupport::Cache::MemoryStore.new
    allow(ApplicationController.cache_store).to receive(:increment) { |*args, **opts| memory.increment(*args, **opts) }
  end

  def signup(n, ip: "203.0.113.1")
    post "/api/signup", params: { user: { email: "u#{n}@example.com", name: "u", password: "password123" } },
                        headers: { "CF-Connecting-IP" => ip }, as: :json
    response.status
  end

  it "新規登録は 1 つの IP から 1 時間に 10 回まで。別の IP には影響しない" do
    expect(Array.new(10) { |i| signup(i) }).to all(eq 201)
    expect(signup(10)).to eq 429
    expect(json["error"]).to include("上限")
    expect(User.count).to eq 10
    expect(signup(11, ip: "203.0.113.2")).to eq 201
  end

  it "IP を変えても、新規登録は全体で 1 日 200 回まで" do
    # 登録そのものは遅い（bcrypt）ので、入力エラーになるリクエストで数える
    statuses = Array.new(201) do |i|
      post "/api/signup", params: { user: { email: "bad" } }, headers: { "CF-Connecting-IP" => "198.51.100.#{i}" }, as: :json
      response.status
    end
    expect(statuses.first(200)).to all(eq 422)
    expect(statuses.last).to eq 429
  end

  it "利用者数は 1 つの IP から 1 時間に 60 回までしか数えない" do
    statuses = Array.new(61) { post("/api/visits", params: { event: "open" }, headers: { "CF-Connecting-IP" => "203.0.113.7" }); response.status }
    expect(statuses).to eq([204] * 60 + [429])
    expect(VisitCount.sum(:people)).to eq 60
  end

  it "ログインは 1 つの IP から 3 分に 10 回まで" do
    statuses = Array.new(11) do
      post "/api/login", params: { email: "x@example.com", password: "wrong" }, headers: { "CF-Connecting-IP" => "203.0.113.9" }, as: :json
      response.status
    end
    expect(statuses).to eq([401] * 10 + [429])
  end

  it "再設定のメールは、IP を変えても同じアドレスには 1 時間に 3 回まで。1 つの IP からは 5 回まで" do
    allow(ResetMail).to receive(:available?).and_return(true)
    ask = lambda do |email, ip|
      post "/api/password_resets", params: { email: }, headers: { "CF-Connecting-IP" => ip }, as: :json
      response.status
    end
    expect(Array.new(4) { |i| ask.(i.odd? ? "a@example.com" : " A@example.com", "203.0.113.#{i}") }).to eq([202] * 3 + [429])
    expect(Array.new(6) { |i| ask.("u#{i}@example.com", "198.51.100.1") }).to eq([202] * 5 + [429])
  end

  it "AI コーチは 1 人 20 回、アカウントを増やしても全体で 1 時間 30 回まで" do
    ask = ->(headers) { post("/api/decisions/0/coach", headers:); response.status }
    first, second = create_list(:user, 2).map { auth_headers(_1) }
    expect(Array.new(21) { ask.(first) }).to eq([404] * 20 + [429])
    expect(Array.new(11) { ask.(second) }).to eq([404] * 10 + [429])
  end
end
