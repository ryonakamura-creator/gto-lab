require "rails_helper"

RSpec.describe StatsQuery do
  let(:user) { create(:user) }
  let(:hand) { create(:hand_record, user:) }

  # 損失（ev_loss）は Decision が EV の一覧から計算する。fold の EV が最善なら、chosen の EV との差が損失になる。
  def decision_with_loss(spot_street:, chosen_ev:)
    create(:decision, hand_record: hand, user:, street: spot_street, chosen_id: "call",
                      options: [{ "id" => "fold", "label" => "フォールド", "ev" => 0, "stdErr" => 0 },
                                { "id" => "call", "label" => "コール", "ev" => chosen_ev, "stdErr" => 0.1 }])
  end

  it "場面ごとの成績を、損失の合計が大きい順に並べる" do
    decision_with_loss(spot_street: 1, chosen_ev: -0.5)
    decision_with_loss(spot_street: 1, chosen_ev: -0.5)
    decision_with_loss(spot_street: 3, chosen_ev: -2.0)

    spots = described_class.new(user).spots
    expect(spots.map { |s| s[:spot_type] }).to eq %w[river_facing_bet flop_facing_bet]
    expect(spots.first).to include(count: 1, total_ev_loss: 2.0, mistake_rate: 1.0)
    expect(spots.last).to include(count: 2, total_ev_loss: 1.0, avg_ev_loss: 0.5)
    expect(spots.first[:label]).to eq "リバー: ベットに対して"
  end

  it "bb/100 は 1 ハンドあたりの収支を 100 倍した値" do
    create(:hand_record, user:, net_bb: 3)
    create(:hand_record, user:, net_bb: -1)
    expect(described_class.new(user).summary).to include(hands: 2, net_bb: 2.0, bb_per_100: 100.0)
  end
end
