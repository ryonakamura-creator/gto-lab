module Api
  class UsersController < ApplicationController
    before_action :authenticate!, only: %i[me destroy]
    # アカウントの大量作成を防ぐ（DB があふれるのと、AI コーチの「1 人あたり」の制限をすり抜けられるのを防ぐ）。
    # 1 つの IP からの回数に加えて、IP を変えられたときのために全体の回数も制限する。
    SIGNUP_LIMITED = -> { render json: { error: "新規登録の回数が上限に達しました。時間をおいて試してください" }, status: :too_many_requests }
    rate_limit to: 10, within: 1.hour, by: -> { client_ip }, only: :create, name: "ip", with: SIGNUP_LIMITED
    rate_limit to: 200, within: 1.day, by: -> { "all" }, only: :create, name: "all", with: SIGNUP_LIMITED
    # 退会のパスワード確認を、総当たりに使われないようにする
    rate_limit to: 10, within: 3.minutes, by: -> { current_user.id }, only: :destroy, name: "destroy",
               with: -> { render json: { error: "試行回数が多すぎます。しばらく待ってください" }, status: :too_many_requests }

    # 新規登録。成功したらすぐ使えるトークンを返す。
    def create
      user = User.new(params.require(:user).permit(:email, :name, :password))
      if user.save
        render json: { token: user.generate_token_for(:api), user: }, status: :created
      else
        render_errors(user)
      end
    end

    def me
      render json: { user: current_user }
    end

    # 退会。盗まれたトークンだけでは消せないように、パスワードを確かめる。
    # 401 を返すと画面側がログインの期限切れとみなすので、パスワード違いは 422 にする。
    def destroy
      unless current_user.authenticate(params[:password].to_s)
        return render json: { error: "パスワードが違います" }, status: :unprocessable_content
      end

      current_user.delete_account!
      head :no_content
    end
  end
end
