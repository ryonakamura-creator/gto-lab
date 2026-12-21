# プレイヤーの 1 回の判断と、その場面の全アクションの EV。
# 場面の種類（spot_type）と評価（grade）はサーバー側で計算して保存し、集計に使う。
class Decision < ApplicationRecord
  belongs_to :hand_record
  belongs_to :user

  STREETS = %w[preflop flop turn river].freeze
  GRADES = %w[best close mistake].freeze

  # 場面の種類と、画面に出す日本語名
  SPOT_LABELS = {
    "preflop_sb_first" => "プリフロップ: SB の最初の行動",
    "preflop_bb_vs_limp" => "プリフロップ: BB（相手がリンプ）",
    "preflop_vs_open" => "プリフロップ: オープンレイズに対して",
    "preflop_vs_3bet" => "プリフロップ: 3bet 以上に対して",
    "flop_first" => "フロップ: 先に行動（相手のベットなし）",
    "flop_facing_bet" => "フロップ: ベットに対して",
    "turn_first" => "ターン: 先に行動（相手のベットなし）",
    "turn_facing_bet" => "ターン: ベットに対して",
    "river_first" => "リバー: 先に行動（相手のベットなし）",
    "river_facing_bet" => "リバー: ベットに対して"
  }.freeze

  # これ未満の EV 差は、シミュレーション誤差を考えて「ほぼ最善」とみなす
  CLOSE_THRESHOLD_BB = 0.3

  validates :street, inclusion: { in: 0..3 }
  validates :chosen_id, :best_id, :chosen_label, :best_label, presence: true
  validates :spot_type, inclusion: { in: SPOT_LABELS.keys }
  validates :grade, inclusion: { in: GRADES }
  validate :options_include_choices

  before_validation :derive_fields

  scope :unreviewed_mistakes, -> { where(grade: "mistake", reviewed_at: nil).order(ev_loss: :desc) }

  def self.classify(street:, hero_button:, to_call_bb:, pot_bb:)
    to_call = to_call_bb.to_f
    if street.zero?
      return "preflop_sb_first" if hero_button && to_call == 0.5 && pot_bb.to_f == 1.5
      return "preflop_bb_vs_limp" if to_call.zero?
      # BB が直面するオープンは、ポットが小さい（〜8bb）。それより大きければ 3bet 以上。
      return pot_bb.to_f <= 8 ? "preflop_vs_open" : "preflop_vs_3bet"
    end
    "#{STREETS[street]}_#{to_call.positive? ? 'facing_bet' : 'first'}"
  end

  def spot_label = SPOT_LABELS[spot_type]

  def as_json(*)
    {
      id:, street:, street_name: STREETS[street], board:, hole_cards:, hero_button:,
      pot_bb: pot_bb.to_f, to_call_bb: to_call_bb.to_f,
      chosen_id:, chosen_label:, best_id:, best_label:,
      chosen_ev: chosen_ev.to_f, best_ev: best_ev.to_f, ev_loss: ev_loss.to_f,
      equity:, pot_odds:, options:, spot_type:, spot_label:, grade:,
      reviewed_at:, review_correct:
    }
  end

  private

  def option(id) = Array(options).find { |o| o["id"] == id }

  def derive_fields
    return if options.blank? || chosen_id.blank?

    best = Array(options).max_by { |o| o["ev"].to_f }
    chosen = option(chosen_id)
    return if best.nil? || chosen.nil?

    self.best_id = best["id"]
    self.best_label = best["label"]
    self.best_ev = best["ev"].to_f
    self.chosen_ev = chosen["ev"].to_f
    self.chosen_label ||= chosen["label"]
    self.ev_loss = [best_ev - chosen_ev, 0].max
    self.spot_type = self.class.classify(street:, hero_button:, to_call_bb:, pot_bb:) if street && !hero_button.nil?
    self.grade = grade_for(best, chosen)
  end

  def grade_for(best, chosen)
    return "best" if best["id"] == chosen["id"]

    noise = 1.5 * Math.hypot(best["stdErr"].to_f, chosen["stdErr"].to_f)
    ev_loss <= [CLOSE_THRESHOLD_BB, noise].max ? "close" : "mistake"
  end

  def options_include_choices
    errors.add(:options, "must include the chosen action") if chosen_id.present? && option(chosen_id).nil?
  end
end
