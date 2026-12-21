# 2〜6 人対戦に対応: 人数・ポジション・判断時点で残っていた人数・それまでのレイズ回数を保存する
class AddMultiwayColumns < ActiveRecord::Migration[8.0]
  def change
    add_column :hand_records, :players, :integer, null: false, default: 2
    add_column :hand_records, :hero_position, :string

    add_column :decisions, :players_in_hand, :integer, null: false, default: 2
    add_column :decisions, :position, :string
    add_column :decisions, :raises_before, :integer
  end
end
