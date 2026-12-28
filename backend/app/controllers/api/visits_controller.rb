module Api
  # 利用者数。数えるのは誰からでも受け付け、見るのは運営者だけ。
  class VisitsController < ApplicationController
    before_action :authenticate!, only: :index
    # いたずらで数を増やされにくくする。学校や会社は 1 つの IP を大勢で使うので、少し余裕を持たせる
    LIMITED = -> { head :too_many_requests }
    rate_limit to: 60, within: 1.hour, by: -> { client_ip }, only: :create, name: "ip", with: LIMITED
    rate_limit to: 5000, within: 1.day, by: -> { "all" }, only: :create, name: "all", with: LIMITED

    def create
      return head :unprocessable_content unless VisitCount::EVENTS.include?(params[:event])

      VisitCount.add!(params[:event], first_in_week: params[:first_in_week] == "1", repeater: params[:repeater] == "1")
      head :no_content
    end

    def index
      return render json: { error: "見つかりません" }, status: :not_found unless current_user.owner?

      render json: VisitCount.report
    end
  end
end
