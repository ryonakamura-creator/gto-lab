# プレイヤーの 1 回の判断と、その場面の全アクションの EV。
# 場面の種類（spot_type）と評価（grade）はサーバー側で計算して保存し、集計に使う。
class Decision < ApplicationRecord
  belongs_to :hand_record
  belongs_to :user

  STREETS = %w[preflop flop turn river].freeze
  GRADES = %w[best close mistake].freeze

  # 場面の種類と、画面に出す日本語名
  POSTFLOP_LABELS = { "first" => "先に行動（相手のベットなし）", "facing_bet" => "ベットに対して" }.freeze
  STREET_LABELS = { "flop" => "フロップ", "turn" => "ターン", "river" => "リバー" }.freeze

  SPOT_LABELS = {
    "preflop_unopened" => "プリフロップ: 誰もレイズしていない（参加するか）",
    "preflop_sb_first" => "プリフロップ: SB の最初の行動", # 2 人対戦のみだった頃のデータ用
    "preflop_bb_vs_limp" => "プリフロップ: BB（リンプされた）",
    "preflop_vs_open" => "プリフロップ: オープンレイズに対して",
    "preflop_vs_3bet" => "プリフロップ: 3bet 以上に対して",
    **STREET_LABELS.flat_map do |street, s_label|
      POSTFLOP_LABELS.flat_map do |kind, k_label|
        [["#{street}_#{kind}", "#{s_label}: #{k_label}"],
         ["#{street}_#{kind}_multiway", "#{s_label}: #{k_label}（3 人以上）"]]
      end
    end.to_h
  }.freeze

  # これ未満の EV 差は、シミュレーション誤差を考えて「ほぼ最善」とみなす
  CLOSE_THRESHOLD_BB = 0.3

  # 復習の間隔（日）。不正解なら翌日。続けて正解するたびに 3 日後、7 日後と空け、3 回目の正解で卒業。
  REVIEW_RETRY_DAYS = 1
  REVIEW_INTERVALS = [3, 7].freeze
  REVIEWS_TO_GRADUATE = REVIEW_INTERVALS.size + 1
  # 「翌日」は利用者の日付で数える（サーバーの時計は UTC）
  REVIEW_TIME_ZONE = "Asia/Tokyo"

  validates :street, inclusion: { in: 0..3 }
  validates :chosen_id, :best_id, :chosen_label, :best_label, presence: true
  validates :spot_type, inclusion: { in: SPOT_LABELS.keys }
  validates :grade, inclusion: { in: GRADES }
  validates :hole_cards, format: { with: /\A([2-9TJQKA][cdhs]){2}\z/ }
  # format は nil を空文字とみなして通すので、nil は別に弾く
  validates :board, format: { with: /\A([2-9TJQKA][cdhs]){0,5}\z/ }, exclusion: { in: [nil] }
  validates :hero_button, inclusion: { in: [true, false] }
  validates :pot_bb, :to_call_bb, numericality: { greater_than_or_equal_to: 0, less_than: HandRecord::MAX_BB }
  validate :options_include_choices

  before_validation :derive_fields

  scope :mistakes, -> { where(grade: "mistake") }
  # 今日出す復習問題: まだ復習していないミスと、次の出題日が来たミス
  scope :due_for_review, -> { mistakes.where(reviewed_at: nil).or(mistakes.where(next_review_on: ..review_today)) }
  # 出題日が来た問題を先に、残りは損失の大きい順に出す
  scope :in_review_order, -> { order(Arel.sql("next_review_on ASC NULLS LAST"), ev_loss: :desc, id: :asc) }
  # 復習したが、次の出題日がまだ来ていないミス
  scope :waiting_for_review, -> { mistakes.where(next_review_on: (review_today + 1)..) }

  def self.review_today = Time.current.in_time_zone(REVIEW_TIME_ZONE).to_date

  # 場面の種類を決める。raises_before（そのストリートで判断前にあったレイズ回数）があればそれを使い、
  # ない古いデータ（2 人対戦のみの頃）はポットの大きさから推定する。
  def self.classify(street:, hero_button:, to_call_bb:, pot_bb:, raises_before: nil, players_in_hand: 2)
    to_call = to_call_bb.to_f
    if street.zero? && !raises_before.nil?
      return to_call.zero? ? "preflop_bb_vs_limp" : "preflop_unopened" if raises_before.zero?
      return raises_before == 1 ? "preflop_vs_open" : "preflop_vs_3bet"
    end
    if street.zero?
      return "preflop_sb_first" if hero_button && to_call == 0.5 && pot_bb.to_f == 1.5
      return "preflop_bb_vs_limp" if to_call.zero?
      # BB が直面するオープンは、ポットが小さい（〜8bb）。それより大きければ 3bet 以上。
      return pot_bb.to_f <= 8 ? "preflop_vs_open" : "preflop_vs_3bet"
    end
    spot = "#{STREETS[street]}_#{to_call.positive? ? 'facing_bet' : 'first'}"
    players_in_hand.to_i > 2 ? "#{spot}_multiway" : spot
  end

  def spot_label = SPOT_LABELS[spot_type]

  def as_json(*)
    {
      id:, street:, street_name: STREETS[street], board:, hole_cards:, hero_button:, players_in_hand:, position:,
      pot_bb: pot_bb.to_f, to_call_bb: to_call_bb.to_f,
      chosen_id:, chosen_label:, best_id:, best_label:,
      chosen_ev: chosen_ev.to_f, best_ev: best_ev.to_f, ev_loss: ev_loss.to_f,
      equity:, pot_odds:, options:, spot_type:, spot_label:, grade:,
      reviewed_at:, review_correct:, coach:,
      next_review_on:, correct_answers_left: [REVIEWS_TO_GRADUATE - review_streak, 0].max
    }
  end

  def due_for_review?
    grade == "mistake" && (reviewed_at.nil? || (next_review_on.present? && next_review_on <= self.class.review_today))
  end

  # 復習の結果を記録し、次の出題日を決める。
  # 出題日でなければ何もしない（二度押しや、応答が届かずに送り直したときに、正解を 2 回と数えない）。
  def record_review!(correct:)
    with_lock do
      next unless due_for_review?

      streak = correct ? review_streak + 1 : 0
      days = correct ? REVIEW_INTERVALS[streak - 1] : REVIEW_RETRY_DAYS
      update!(reviewed_at: Time.current, review_correct: correct, review_streak: streak,
              next_review_on: days && (self.class.review_today + days))
    end
  end

  # 選択肢の評価。対戦の採点と復習の答え合わせで同じ基準を使う。
  # 最善との差が 0.3bb 以内か、シミュレーションの誤差の範囲なら「ほぼ最善」にする。
  def grade_for(choice)
    best = option(best_id)
    return "best" if choice["id"] == best["id"]

    noise = 1.5 * Math.hypot(best["stdErr"].to_f, choice["stdErr"].to_f)
    loss_of(choice) <= [CLOSE_THRESHOLD_BB, noise].max ? "close" : "mistake"
  end

  # 最善の手と比べた損失（bb）。0.3 のはずが 0.30000000000000004 になる小数の誤差は、丸めて取り除く。
  def loss_of(choice) = [option(best_id)["ev"].to_f - choice["ev"].to_f, 0].max.round(3)

  # 「最善」の対象にしない手か（選ぶことはできる。画面側の isExcluded と対応）。
  # どちらも、この CPU が相手だと EV が実戦より高く出る。大きすぎるオールインは画面側で印を付けて送ってくる。
  def excluded?(option) = option["oversized"].present? || (option["id"] == "call" && open_spot?)

  # プリフロップで、まだ誰も参加していない場面か（ポットがブラインドの 1.5bb だけ）。ここでのコールは一番乗りのリンプ
  def open_spot? = street == 0 && pot_bb.to_f == 1.5 && to_call_bb.to_f.positive?

  private

  def option(id) = Array(options).find { |o| o["id"] == id }

  def derive_fields
    return if options.blank? || chosen_id.blank?

    best = Array(options).reject { |o| excluded?(o) }.max_by { |o| o["ev"].to_f }
    chosen = option(chosen_id)
    return if best.nil? || chosen.nil?

    self.best_id = best["id"]
    self.best_label = best["label"]
    self.best_ev = best["ev"].to_f
    self.chosen_ev = chosen["ev"].to_f
    self.chosen_label ||= chosen["label"]
    self.ev_loss = loss_of(chosen)
    if street && !hero_button.nil?
      self.spot_type = self.class.classify(street:, hero_button:, to_call_bb:, pot_bb:, raises_before:, players_in_hand:)
    end
    self.grade = grade_for(chosen)
  end

  def options_include_choices
    errors.add(:options, "must include the chosen action") if chosen_id.present? && option(chosen_id).nil?
  end
end
