class HandRecord < ApplicationRecord
  belongs_to :user
  has_many :decisions, dependent: :delete_all

  RESULTS = %w[win lose split].freeze
  MAX_BB = 1_000_000 # DB の列（整数 6 桁 + 小数 2 桁）に入る上限

  validates :stack_bb, numericality: { greater_than: 0, less_than: MAX_BB }
  validates :net_bb, numericality: { greater_than: -MAX_BB, less_than: MAX_BB }
  validates :result, inclusion: { in: RESULTS }
  validates :hero_cards, format: { with: /\A([2-9TJQKA][cdhs]){2}\z/ }
  validates :board, format: { with: /\A([2-9TJQKA][cdhs]){0,5}\z/ }, exclusion: { in: [nil] }
  validates :hero_button, :showdown, inclusion: { in: [true, false] }
  validates :client_key, length: { in: 1..64 }, allow_nil: true
  validates :players, inclusion: { in: 2..6 }
  # ショーダウンした CPU の手札（複数人ならスペース区切り）
  validates :cpu_cards, format: { with: /\A([2-9TJQKA][cdhs]){2}( ([2-9TJQKA][cdhs]){2}){0,4}\z/ }, allow_nil: true

  before_validation { self.played_at ||= Time.current }

  scope :recent, -> { order(played_at: :desc) }
end
