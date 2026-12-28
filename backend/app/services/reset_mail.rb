require "net/http"

# パスワード再設定のメール。Render の無料プランは SMTP の通信を止めているので、Brevo の HTTP API で送る。
# https://developers.brevo.com/reference/send-transac-email
class ResetMail
  class Error < StandardError; end

  ENDPOINT = URI("https://api.brevo.com/v3/smtp/email")

  # 送る準備ができているか。開発環境では、設定がなければメールの代わりにログへ出す。
  def self.available? = configured? || Rails.env.development?

  def self.configured? = %w[BREVO_API_KEY MAIL_FROM APP_URL].all? { ENV[_1].present? }

  def self.deliver(user)
    text = body_for(user)
    return Rails.logger.info("[mail] 開発環境なので送りません\n#{text}") if !configured? && Rails.env.development?

    request = Net::HTTP::Post.new(ENDPOINT, "api-key" => ENV.fetch("BREVO_API_KEY"), "Content-Type" => "application/json", "Accept" => "application/json")
    request.body = {
      sender: { name: "GTO Lab", email: ENV.fetch("MAIL_FROM") },
      to: [{ email: user.email }],
      subject: "【GTO Lab】パスワードの再設定",
      textContent: text
    }.to_json
    response = Net::HTTP.start(ENDPOINT.host, ENDPOINT.port, use_ssl: true, open_timeout: 5, read_timeout: 15) { _1.request(request) }
    # 返事の本文には宛先が入ることがあるので、ログに残るエラーには番号だけを入れる
    raise Error, "Brevo returned #{response.code}" unless response.is_a?(Net::HTTPSuccess)
  end

  # トークンは # の後ろに置く。ブラウザは # から後ろをサーバーへ送らないので、アクセスの記録に残らない。
  def self.body_for(user)
    url = "#{ENV["APP_URL"].presence || "http://localhost:5173/"}#reset/#{user.generate_token_for(:password_reset)}"
    <<~TEXT
      GTO Lab のパスワードを再設定するには、次のリンクを開いてください。
      リンクは 30 分間、1 回だけ使えます。

      #{url}

      心当たりがないときは、このメールを無視してください。パスワードは変わりません。
    TEXT
  end
end
