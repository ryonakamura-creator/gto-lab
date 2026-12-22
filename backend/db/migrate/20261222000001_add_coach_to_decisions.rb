# AI コーチの解説を判断ごとに保存する（同じ場面で何度も Claude を呼ばないため）
class AddCoachToDecisions < ActiveRecord::Migration[8.0]
  def change
    add_column :decisions, :coach, :jsonb
    add_column :decisions, :coached_at, :datetime
  end
end
