require "rails_helper"

RSpec.describe Coach::Explainer do
  let(:decision) { create(:decision, equity: 0.3, pot_odds: 0.4) }

  it "検証に通った解説を返し、計算済みの事実だけをプロンプトに入れる" do
    client = FakeClaude.new(good_answer)
    result = described_class.new(client:).call(decision)

    expect(result.status).to eq "verified"
    expect(result.to_h[:answer]["best_action_id"]).to eq "fold"
    prompt = client.requests.first[:messages].first[:content]
    expect(prompt).to include("ev:call = -1.2bb", "equity = 30.0%", "pot_odds = 40.0%")
    expect(client.requests.first[:model]).to eq "claude-opus-5-6"
  end

  it "数字が違えば何が違うかを伝えて 1 回だけ書き直させる" do
    bad = good_answer(tip: "相手は 65% の確率で降ります。")
    client = FakeClaude.new(bad, good_answer)
    result = described_class.new(client:).call(decision)

    expect(result.status).to eq "verified"
    expect(result.attempts).to eq 2
    retry_msg = client.requests.last[:messages].last[:content].first
    expect(retry_msg).to include(type: "tool_result", is_error: true)
    expect(retry_msg[:content]).to include("65%")
    expect(result.usage).to eq("input_tokens" => 2400, "output_tokens" => 600)
  end

  it "書き直しても数字が合わなければ、本文を出さずに問題点だけ返す" do
    bad = good_answer(best_action_id: "call")
    result = described_class.new(client: FakeClaude.new(bad, bad)).call(decision)

    expect(result.status).to eq "rejected"
    expect(result.to_h[:answer]).to be_nil
    expect(result.problems).not_to be_empty
  end

  it "ツールで答えなかったら（断られた場合など）エラーにする" do
    client = FakeClaude.new(good_answer, stop_reason: :refusal)
    expect { described_class.new(client:).call(decision) }.to raise_error(Coach::Error)
  end
end
