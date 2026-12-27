# 同じハンドの二重保存を防ぐ。client_key は、ブラウザがハンドごとに付ける番号（古いデータにはない）
class AddClientKeyToHandRecords < ActiveRecord::Migration[8.0]
  def change
    add_column :hand_records, :client_key, :string
    add_index :hand_records, %i[user_id client_key], unique: true
  end
end
