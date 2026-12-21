require "rails_helper"

RSpec.describe Decision do
  describe ".classify" do
    it "プリフロップの場面を分類する" do
      expect(described_class.classify(street: 0, hero_button: true, to_call_bb: 0.5, pot_bb: 1.5)).to eq "preflop_sb_first"
      expect(described_class.classify(street: 0, hero_button: false, to_call_bb: 0, pot_bb: 2)).to eq "preflop_bb_vs_limp"
      expect(described_class.classify(street: 0, hero_button: false, to_call_bb: 1.5, pot_bb: 3.5)).to eq "preflop_vs_open"
      expect(described_class.classify(street: 0, hero_button: true, to_call_bb: 5, pot_bb: 10.5)).to eq "preflop_vs_3bet"
    end

    it "フロップ以降はベットに直面しているかで分ける" do
      expect(described_class.classify(street: 2, hero_button: false, to_call_bb: 0, pot_bb: 10)).to eq "turn_first"
      expect(described_class.classify(street: 3, hero_button: true, to_call_bb: 4, pot_bb: 14)).to eq "river_facing_bet"
    end
  end

  describe "保存時の計算" do
    it "最善手・損失・場面・評価を options から求める" do
      d = create(:decision)
      expect(d.best_id).to eq "fold"
      expect(d.ev_loss.to_f).to eq 1.2
      expect(d.spot_type).to eq "flop_facing_bet"
      expect(d.grade).to eq "mistake"
    end

    it "誤差の範囲の差は close と評価する" do
      opts = [{ "id" => "fold", "label" => "F", "ev" => 0, "stdErr" => 0 }, { "id" => "call", "label" => "C", "ev" => -0.2, "stdErr" => 0.1 }]
      expect(create(:decision, options: opts).grade).to eq "close"
    end

    it "最善手を選べば best" do
      expect(create(:decision, chosen_id: "fold", chosen_label: "フォールド").grade).to eq "best"
    end

    it "選択肢にないアクションは保存できない" do
      expect(build(:decision, chosen_id: "raise")).not_to be_valid
    end
  end
end
