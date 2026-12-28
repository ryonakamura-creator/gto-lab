# 1 日ごとの利用者数。合計の数だけを持ち、誰が使ったか（ID・IP アドレスなど）は記録しない。
class CreateVisitCounts < ActiveRecord::Migration[8.0]
  def change
    create_table :visit_counts do |t|
      t.date :day, null: false
      t.string :event, null: false                # open: アプリを開いた / play: 1 ハンド以上遊んだ
      t.integer :people, null: false, default: 0  # その日の人数
      t.integer :first_in_week, null: false, default: 0 # うち、その週で初めての人（足すと週の人数になる）
      t.integer :repeaters, null: false, default: 0     # うち、前の日までに来たことがある人
      t.index %i[day event], unique: true
    end
  end
end
