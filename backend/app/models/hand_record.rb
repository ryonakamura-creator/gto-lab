class HandRecord < ApplicationRecord
  belongs_to :user
  has_many :decisions, dependent: :delete_all

  RESULTS = %w[win lose split].freeze

  validates :stack_bb, numericality: { greater_than: 0 }
  validates :net_bb, numericality: true
  validates :result, inclusion: { in: RESULTS }
  validates :hero_cards, format: { with: /\A([2-9TJQKA][cdhs]){2}\z/ }
  validates :board, format: { with: /\A([2-9TJQKA][cdhs]){0,5}\z/ }

  before_validation { self.played_at ||= Time.current }

  scope :recent, -> { order(played_at: :desc) }
end
