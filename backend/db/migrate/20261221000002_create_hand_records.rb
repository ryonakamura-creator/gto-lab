class CreateHandRecords < ActiveRecord::Migration[8.0]
  def change
    create_table :hand_records do |t|
      t.references :user, null: false, foreign_key: true
      t.decimal :stack_bb, precision: 8, scale: 2, null: false
      t.decimal :net_bb, precision: 8, scale: 2, null: false
      t.boolean :hero_button, null: false
      t.string :hero_cards, null: false
      t.string :cpu_cards
      t.string :board, null: false, default: ""
      t.string :result, null: false # win / lose / split
      t.boolean :showdown, null: false, default: false
      t.jsonb :log, null: false, default: []
      t.datetime :played_at, null: false
      t.timestamps
    end
    # 「自分の最近のハンド」「日別の集計」を速くするための複合インデックス
    add_index :hand_records, [:user_id, :played_at]
  end
end
