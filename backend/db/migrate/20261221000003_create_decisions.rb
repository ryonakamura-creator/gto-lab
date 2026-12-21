class CreateDecisions < ActiveRecord::Migration[8.0]
  def change
    create_table :decisions do |t|
      t.references :hand_record, null: false, foreign_key: { on_delete: :cascade }
      # 集計クエリで毎回 JOIN しなくて済むよう、user_id を非正規化して持つ
      t.references :user, null: false, foreign_key: true
      t.integer :street, null: false
      t.string :board, null: false, default: ""
      t.string :hole_cards, null: false
      t.boolean :hero_button, null: false
      t.decimal :pot_bb, precision: 8, scale: 2, null: false
      t.decimal :to_call_bb, precision: 8, scale: 2, null: false, default: 0
      t.string :chosen_id, null: false
      t.string :chosen_label, null: false
      t.string :best_id, null: false
      t.string :best_label, null: false
      t.decimal :chosen_ev, precision: 10, scale: 3, null: false
      t.decimal :best_ev, precision: 10, scale: 3, null: false
      t.decimal :ev_loss, precision: 10, scale: 3, null: false
      t.float :equity
      t.float :pot_odds
      t.jsonb :options, null: false, default: []
      t.string :spot_type, null: false
      t.string :grade, null: false # best / close / mistake
      t.datetime :reviewed_at
      t.boolean :review_correct
      t.timestamps
    end
    add_index :decisions, [:user_id, :spot_type]
    # 「まだ復習していないミス」を損失の大きい順に取り出すための部分インデックス
    add_index :decisions, [:user_id, :ev_loss], where: "grade = 'mistake' AND reviewed_at IS NULL", name: "index_decisions_on_unreviewed_mistakes"
  end
end
