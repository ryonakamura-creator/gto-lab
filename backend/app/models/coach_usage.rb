# 退会した人の AI コーチの利用時刻（個人の情報は持たない）。
class CoachUsage < ApplicationRecord
  WINDOW = 24.hours

  # 直近 24 時間に作った解説の数。退会した人の分も含める。
  def self.recent_count
    Decision.where(coached_at: WINDOW.ago..).count + where(used_at: WINDOW.ago..).count
  end

  # 退会で消える判断のうち、まだ上限の計算に必要な分だけを残す。古くなった記録はここで片づける。
  def self.keep_from(decisions)
    where(used_at: ...WINDOW.ago).delete_all
    times = decisions.where(coached_at: WINDOW.ago..).pluck(:coached_at)
    insert_all!(times.map { |used_at| { used_at: } }) if times.any?
  end
end
