require "rails_helper"

RSpec.describe Decision do
  describe ".classify" do
    it "プリフロップの場面を分類する" do
      expect(described_class.classify(street: 0, hero_button: true, to_call_bb: 0.5, pot_bb: 1.5)).to eq "preflop_sb_first"
      expect(described_class.classify(street: 0, hero_button: false, to_call_bb: 0, pot_bb: 2)).to eq "preflop_bb_vs_limp"
      expect(described_class.classify(street: 0, hero_button: false, to_call_bb: 1.5, pot_bb: 3.5)).to eq "preflop_vs_open"
      expect(described_class.classify(street: 0, hero_button: true, to_call_bb: 5, pot_bb: 10.5)).to eq "preflop_vs_3bet"
    end

    it "レイズ回数が分かればそれでプリフロップを分類する（多人数）" do
      c = ->(to_call, raises) { described_class.classify(street: 0, hero_button: false, to_call_bb: to_call, pot_bb: 4.5, raises_before: raises, players_in_hand: 5) }
      expect(c.(1, 0)).to eq "preflop_unopened"
      expect(c.(0, 0)).to eq "preflop_bb_vs_limp"
      expect(c.(2.5, 1)).to eq "preflop_vs_open"
      expect(c.(9, 2)).to eq "preflop_vs_3bet"
    end

    it "フロップ以降は 3 人以上ならマルチウェイとして分ける" do
      expect(described_class.classify(street: 1, hero_button: false, to_call_bb: 2, pot_bb: 8, players_in_hand: 3)).to eq "flop_facing_bet_multiway"
      expect(described_class.classify(street: 1, hero_button: false, to_call_bb: 2, pot_bb: 8, players_in_hand: 2)).to eq "flop_facing_bet"
      expect(Decision::SPOT_LABELS["river_first_multiway"]).to eq "リバー: 先に行動（相手のベットなし）（3 人以上）"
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

    it "大きすぎるオールインは、EV が一番高くても最善にしない" do
      opts = [{ "id" => "check", "label" => "チェック", "ev" => 2.0, "stdErr" => 0.1 }, { "id" => "b33", "label" => "ベット", "ev" => 2.8, "stdErr" => 0.1 },
              { "id" => "allin", "label" => "オールイン", "ev" => 3.8, "stdErr" => 0.3, "oversized" => true }]
      d = create(:decision, options: opts, chosen_id: "check", chosen_label: "チェック")
      expect(d.best_id).to eq "b33"
      expect(d.ev_loss.to_f).to eq 0.8
    end

    it "最善手を選べば best" do
      expect(create(:decision, chosen_id: "fold", chosen_label: "フォールド").grade).to eq "best"
    end

    it "選択肢にないアクションは保存できない" do
      expect(build(:decision, chosen_id: "raise")).not_to be_valid
    end
  end
end
