# 復習の間隔をあけた再出題。next_review_on は次に出題する日（日本時間）、
# review_streak は復習で続けて正解した回数。復習済みで next_review_on が空なら「卒業」。
class AddReviewScheduleToDecisions < ActiveRecord::Migration[8.0]
  def up
    add_column :decisions, :review_streak, :integer, default: 0, null: false
    add_column :decisions, :next_review_on, :date

    # これまでに復習した問題も予定に入れる。正解は復習日の 3 日後、不正解は翌日（過ぎていればすぐ出題される）
    execute <<~SQL
      UPDATE decisions
      SET review_streak = CASE WHEN review_correct THEN 1 ELSE 0 END,
          next_review_on = (reviewed_at AT TIME ZONE 'UTC' AT TIME ZONE 'Asia/Tokyo')::date
                           + CASE WHEN review_correct THEN 3 ELSE 1 END
      WHERE grade = 'mistake' AND reviewed_at IS NOT NULL
    SQL

    remove_index :decisions, name: "index_decisions_on_unreviewed_mistakes"
    add_index :decisions, %i[user_id next_review_on], where: "grade = 'mistake'", name: "index_decisions_on_review_schedule"
  end

  def down
    remove_index :decisions, name: "index_decisions_on_review_schedule"
    add_index :decisions, %i[user_id ev_loss], where: "grade = 'mistake' AND reviewed_at IS NULL", name: "index_decisions_on_unreviewed_mistakes"
    remove_column :decisions, :next_review_on
    remove_column :decisions, :review_streak
  end
end
