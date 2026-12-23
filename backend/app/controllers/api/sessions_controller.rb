module Api
  class SessionsController < ApplicationController
    # 総当たり攻撃対策（Rails 8 の組み込みレート制限）
    rate_limit to: 10, within: 3.minutes, by: -> { client_ip }, only: :create,
               with: -> { render json: { error: "試行回数が多すぎます。しばらく待ってください" }, status: :too_many_requests }

    def create
      user = User.authenticate_by(email: params[:email].to_s, password: params[:password].to_s)
      if user
        render json: { token: user.generate_token_for(:api), user: }
      else
        render json: { error: "メールアドレスかパスワードが違います" }, status: :unauthorized
      end
    end
  end
end
