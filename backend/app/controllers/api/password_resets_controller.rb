module Api
  # パスワードの再設定。create でメールを送り、update で新しいパスワードに変える。
  class PasswordResetsController < ApplicationController
    LIMITED = -> { render json: { error: "回数が上限に達しました。時間をおいて試してください" }, status: :too_many_requests }
    rate_limit to: 5, within: 1.hour, by: -> { client_ip }, only: :create, name: "ip", with: LIMITED
    # 同じ人に大量のメールが届かないようにする。登録がないアドレスも同じように数えるので、登録の有無はわからない
    rate_limit to: 3, within: 1.hour, by: -> { Digest::SHA256.hexdigest(email) }, only: :create, name: "email", with: LIMITED
    # メールの無料枠（1 日 300 通）を使い切られないようにする
    rate_limit to: 200, within: 1.day, by: -> { "all" }, only: :create, name: "all", with: LIMITED
    rate_limit to: 10, within: 3.minutes, by: -> { client_ip }, only: :update, name: "update", with: LIMITED

    def create
      unless ResetMail.available?
        return render json: { error: "パスワードの再設定は、まだ使えません" }, status: :service_unavailable
      end

      ResetMailJob.perform_later(email)
      head :accepted
    end

    def update
      user = User.find_by_token_for(:password_reset, params[:token].to_s)
      unless user
        return render json: { error: "リンクの期限が切れているか、すでに使われています。もう一度メールを送ってください" }, status: :unprocessable_content
      end

      # 空文字だと has_secure_password は何も変えずに成功するので、nil にしてエラーにする
      if user.update(password: params[:password].to_s.presence)
        render json: { token: user.generate_token_for(:api), user: }
      else
        render_errors(user)
      end
    end

    private

    def email = User.normalize_value_for(:email, params[:email].to_s)
  end
end
