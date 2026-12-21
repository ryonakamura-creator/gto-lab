class HandRecord < ApplicationRecord
  belongs_to :user
  has_many :decisions, dependent: :delete_all

  RESULTS = %w[win lose split].freeze

  validates :stack_bb, numericality: { greater_than: 0 }
  validates :net_bb, numericality: true
  validates :result, inclusion: { in: RESULTS }
  validates :hero_cards, format: { with: /\A([2-9TJQKA][cdhs]){2}\z/ }
  validates :board, format: { with: /\A([2-9TJQKA][cdhs]){0,5}\z/ }
  validates :players, inclusion: { in: 2..6 }
  # ショーダウンした CPU の手札（複数人ならスペース区切り）
  validates :cpu_cards, format: { with: /\A([2-9TJQKA][cdhs]){2}( ([2-9TJQKA][cdhs]){2}){0,4}\z/ }, allow_nil: true

  before_validation { self.played_at ||= Time.current }

  scope :recent, -> { order(played_at: :desc) }
end
