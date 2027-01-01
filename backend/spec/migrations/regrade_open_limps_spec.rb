require "rails_helper"
require Rails.root.join("db/migrate/20270101000001_regrade_open_limps")

RSpec.describe RegradeOpenLimps do
  it "「リンプが最善」だった判断だけを、新しい決め方で採点し直す" do
    opts = [{ "id" => "fold", "label" => "フォールド", "ev" => 0, "stdErr" => 0 }, { "id" => "call", "label" => "コール 1bb", "ev" => 1.2, "stdErr" => 0.1 },
            { "id" => "open25", "label" => "レイズ", "ev" => -0.4, "stdErr" => 0.1 }]
    spot = { street: 0, board: "", to_call_bb: 1, options: opts, chosen_id: "fold", chosen_label: "フォールド", raises_before: 0 }
    limp = create(:decision, **spot, pot_bb: 1.5)
    over_limp = create(:decision, **spot, pot_bb: 2.5)
    old = { best_id: "call", best_label: "コール 1bb", best_ev: 1.2, ev_loss: 1.2, grade: "mistake", coach: { "summary" => "前の解説" } }
    [limp, over_limp].each { |d| d.update_columns(old) }

    described_class.new.tap { |m| m.verbose = false }.up

    expect(limp.reload).to have_attributes(best_id: "fold", ev_loss: 0, grade: "best", coach: nil)
    expect(over_limp.reload).to have_attributes(best_id: "call", grade: "mistake", coach: old[:coach])
  end
end
