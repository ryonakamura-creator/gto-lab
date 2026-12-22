require "rails_helper"

RSpec.describe "AI コーチ API", type: :request do
  let(:user) { create(:user) }
  let(:decision) { create(:decision, hand_record: create(:hand_record, user:), user:, equity: 0.3, pot_odds: 0.4) }

  around do |ex|
    old = ENV["ANTHROPIC_API_KEY"]
    ENV["ANTHROPIC_API_KEY"] = "test-key"
    ex.run
  ensure
    ENV["ANTHROPIC_API_KEY"] = old
  end

  def fake(*answers)
    FakeClaude.new(*answers).tap { |c| allow(Anthropic::Client).to receive(:new).and_return(c) }
  end

  it "解説を返して保存し、2 回目は API を呼ばずに保存したものを返す" do
    client = fake(good_answer)
    post "/api/decisions/#{decision.id}/coach", headers: auth_headers(user)
    expect(response).to have_http_status(:ok)
    expect(json["status"]).to eq "verified"
    expect(json.dig("answer", "verdict")).to include("フォールド")

    post "/api/decisions/#{decision.id}/coach", headers: auth_headers(user)
    expect(json["status"]).to eq "verified"
    expect(client.requests.size).to eq 1
    expect(decision.reload.coach["status"]).to eq "verified"
  end

  it "検証に通らなかった解説は本文を返さない" do
    bad = good_answer(best_action_id: "call")
    fake(bad, bad)
    post "/api/decisions/#{decision.id}/coach", headers: auth_headers(user)
    expect(json["status"]).to eq "rejected"
    expect(json["answer"]).to be_nil
  end

  it "他人の判断には使えない" do
    other = create(:user)
    post "/api/decisions/#{decision.id}/coach", headers: auth_headers(other)
    expect(response).to have_http_status(:not_found)
  end

  it "ログインしていなければ 401" do
    post "/api/decisions/#{decision.id}/coach"
    expect(response).to have_http_status(:unauthorized)
  end

  it "API キーがなければ 503 で、理由を返す" do
    ENV["ANTHROPIC_API_KEY"] = nil
    post "/api/decisions/#{decision.id}/coach", headers: auth_headers(user)
    expect(response).to have_http_status(:service_unavailable)
    expect(json["error"]).to include("ANTHROPIC_API_KEY")
  end

  it "Claude から答えを受け取れなければ 502" do
    FakeClaude.new(good_answer, stop_reason: :refusal).tap { |c| allow(Anthropic::Client).to receive(:new).and_return(c) }
    post "/api/decisions/#{decision.id}/coach", headers: auth_headers(user)
    expect(response).to have_http_status(:bad_gateway)
    expect(decision.reload.coach).to be_nil
  end
end
