class User < ApplicationRecord
  has_secure_password
  has_many :hand_records, dependent: :destroy
  has_many :decisions, dependent: :destroy

  # API 用のトークン。パスワードを変えると password_salt が変わり、古いトークンは自動で無効になる。
  generates_token_for :api, expires_in: 30.days do
    password_salt&.last(10)
  end

  # パスワード再設定のメールに入れるトークン。パスワードを変えると無効になるので、1 回しか使えない。
  generates_token_for :password_reset, expires_in: 30.minutes do
    password_salt&.last(10)
  end

  normalizes :email, with: ->(e) { e.strip.downcase }

  validates :email, presence: true, uniqueness: true, format: { with: URI::MailTo::EMAIL_REGEXP }
  validates :name, presence: true, length: { maximum: 30 }
  validates :password, length: { minimum: 8 }, allow_nil: true

  # アカウントと、保存したハンド・判断をまとめて消す。1 件ずつ読み込まず SQL で消すので、ハンドが多くても速い。
  def delete_account!
    with_lock do
      CoachUsage.keep_from(decisions)
      decisions.delete_all
      hand_records.delete_all
      destroy!
    end
  end

  # 運営者か（利用者数の画面を見られる）。環境変数 OWNER_EMAIL のアドレスで登録した人だけ。
  def owner? = ENV["OWNER_EMAIL"].present? && email == ENV["OWNER_EMAIL"].strip.downcase

  def as_json(*) = { id:, email:, name:, owner: owner? }
end
