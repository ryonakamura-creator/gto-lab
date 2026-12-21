class User < ApplicationRecord
  has_secure_password
  has_many :hand_records, dependent: :destroy
  has_many :decisions, dependent: :destroy

  # API 用のトークン。パスワードを変えると password_salt が変わり、古いトークンは自動で無効になる。
  generates_token_for :api, expires_in: 30.days do
    password_salt&.last(10)
  end

  normalizes :email, with: ->(e) { e.strip.downcase }

  validates :email, presence: true, uniqueness: true, format: { with: URI::MailTo::EMAIL_REGEXP }
  validates :name, presence: true, length: { maximum: 30 }
  validates :password, length: { minimum: 8 }, allow_nil: true

  def as_json(*) = { id:, email:, name: }
end
