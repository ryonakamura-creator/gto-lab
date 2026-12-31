# 1 日ごとの利用者数（合計だけ。個人の情報は持たない）。
#
# 「同じ人を 2 回数えない」のはブラウザ側の役目で、その日・その週で初めてのときだけ知らせてくる（src/api/visits.ts）。
# サーバーは人を見分けられないので、数字は目安になる（端末を 2 台使う人は 2 人に見える）。
class VisitCount < ApplicationRecord
  # open = 開いた、play = CPU 対戦を 1 ハンド終えた、drill = 問題ドリルを 1 問答えた
  EVENTS = %w[open play drill].freeze
  # 利用者の日付で数える（サーバーの時計は UTC）
  TIME_ZONE = "Asia/Tokyo"
  DAYS = 14
  WEEKS = 8

  def self.today = Time.current.in_time_zone(TIME_ZONE).to_date

  # 1 人分を足す。同時に届いても数え落とさないように、足し算はデータベースにさせる。
  def self.add!(event, first_in_week:, repeater:)
    upsert({ day: today, event:, people: 1, first_in_week: first_in_week ? 1 : 0, repeaters: repeater ? 1 : 0 },
           unique_by: %i[day event],
           on_duplicate: Arel.sql(%w[people first_in_week repeaters].map { |c| "#{c} = visit_counts.#{c} + EXCLUDED.#{c}" }.join(", ")))
  end

  # 直近の日ごと・週ごと（月曜始まり）の人数。新しい順で、記録のない日も 0 で埋める。
  def self.report
    this_week = today.beginning_of_week
    from = [this_week - (WEEKS - 1).weeks, today - (DAYS - 1)].min
    rows = where(day: from..).to_a
    by_day = rows.index_by { |r| [r.day, r.event] }
    by_week = rows.group_by { |r| [r.day.beginning_of_week, r.event] }.transform_values { |rs| rs.sum(&:first_in_week) }
    {
      days: Array.new(DAYS) do |i|
        day = today - i
        open, play, drill = EVENTS.map { |e| by_day[[day, e]] }
        { date: day, open: open&.people.to_i, play: play&.people.to_i, drill: drill&.people.to_i, repeaters: open&.repeaters.to_i }
      end,
      weeks: Array.new(WEEKS) do |i|
        start = this_week - i.weeks
        { start:, **EVENTS.to_h { |e| [e.to_sym, by_week[[start, e]].to_i] } }
      end
    }
  end
end
