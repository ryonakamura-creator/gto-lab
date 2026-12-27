# 退会した人が使った AI コーチの回数。退会で判断の記録が消えても、全体の 1 日の上限を正しく数えるために残す。
# 誰が使ったかは記録しない。
class CreateCoachUsages < ActiveRecord::Migration[8.0]
  def change
    create_table :coach_usages do |t|
      t.datetime :used_at, null: false, index: true
    end
  end
end
