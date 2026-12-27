# 成績の集計。ActiveRecord の group / SQL 集計関数で DB 側で計算する
# （全件を Ruby に読み込んでから数えない）。
class StatsQuery
  def initialize(user)
    @user = user
  end

  def summary
    hands = @user.hand_records
    decisions = @user.decisions
    hand_count = hands.count
    net = hands.sum(:net_bb).to_f
    totals = decisions.pick(
      Arel.sql("COUNT(*)"),
      Arel.sql("COALESCE(AVG(ev_loss), 0)"),
      Arel.sql("COALESCE(AVG(CASE WHEN grade <> 'mistake' THEN 1.0 ELSE 0 END), 0)")
    )
    {
      hands: hand_count,
      net_bb: net.round(2),
      bb_per_100: hand_count.positive? ? (net / hand_count * 100).round(1) : 0,
      decisions: totals[0].to_i,
      avg_ev_loss: totals[1].to_f.round(3),
      good_rate: totals[2].to_f.round(3),
      due_reviews: decisions.due_for_review.count,
      waiting_reviews: decisions.waiting_for_review.count,
      next_review_on: decisions.waiting_for_review.minimum(:next_review_on)
    }
  end

  # 場面の種類ごとの成績。損失の合計が大きい＝伸びしろが大きい順に並べる。
  def spots
    @user.decisions
         .group(:spot_type)
         .order(Arel.sql("SUM(ev_loss) DESC"))
         .pluck(
           :spot_type,
           Arel.sql("COUNT(*)"),
           Arel.sql("AVG(ev_loss)"),
           Arel.sql("SUM(ev_loss)"),
           Arel.sql("AVG(CASE WHEN grade = 'mistake' THEN 1.0 ELSE 0 END)")
         ).map do |spot, n, avg, total, mistake_rate|
           {
             spot_type: spot, label: Decision::SPOT_LABELS[spot], count: n,
             avg_ev_loss: avg.to_f.round(3), total_ev_loss: total.to_f.round(2), mistake_rate: mistake_rate.to_f.round(3)
           }
         end
  end

  # 日別の推移（最新 30 日分）
  def daily
    @user.hand_records
         .group(Arel.sql("DATE(played_at)"))
         .order(Arel.sql("DATE(played_at) DESC"))
         .limit(30)
         .pluck(Arel.sql("DATE(played_at)"), Arel.sql("COUNT(*)"), Arel.sql("SUM(net_bb)"))
         .map { |date, n, net| { date: date.to_s, hands: n, net_bb: net.to_f.round(2) } }
         .reverse
  end
end
