module Api
  class UsersController < ApplicationController
    before_action :authenticate!, only: :me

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
  end
end
