require "rails_helper"

RSpec.describe Coach::Check do
  let(:decision) { create(:decision, equity: 0.3, pot_odds: 0.4) }
  let(:facts) { Coach::Facts.new(decision) }

  def problems(answer) = described_class.new(facts, answer).problems

  it "事実どおりの解説は問題なし" do
    expect(problems(good_answer)).to be_empty
  end

  it "最善手を取り違えたら指摘する" do
    expect(problems(good_answer(best_action_id: "call")).first).to include("fold")
  end

  it "申告した数字が事実と違えば指摘する" do
    answer = good_answer(points: [{ "text" => "勝率は 30% です。", "figures" => [{ "fact" => "equity", "value" => 45 }] }])
    expect(problems(answer)).to contain_exactly(a_string_including("equity", "30.0%"))
  end

  it "存在しない事実のキーは指摘する" do
    answer = good_answer(points: [{ "text" => "相手はよくブラフします。", "figures" => [{ "fact" => "bluff_rate", "value" => 20 }] }])
    expect(problems(answer)).to contain_exactly(a_string_including("bluff_rate"))
  end

  it "文中に事実から出てこない数字があれば指摘する（でっち上げの検出）" do
    answer = good_answer(tip: "相手は 65% の確率でベットを降ります。")
    expect(problems(answer)).to contain_exactly(a_string_including("65%"))
  end

  it "EV の差や、勝率と必要勝率の差は認める" do
    answer = good_answer(tip: "オールインよりコールの方が 4.8bb ましですが、勝率が 10% 足りません。")
    expect(problems(answer)).to be_empty
  end

  it "丸めた数字や全角の数字も認める" do
    decision.update!(equity: 0.3049)
    answer = good_answer(tip: "勝率は約３０％なので、４０％には届きません。")
    expect(problems(answer)).to be_empty
  end

  it "選択肢の名前に入っている数字（コール 3.3bb など）は認める" do
    expect(problems(good_answer(tip: "3.3bb を払う価値はありません。"))).to be_empty
  end
end
