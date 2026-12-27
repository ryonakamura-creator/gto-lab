module Api
  # 復習: 過去にミスした場面を、日をあけて何度か出題する（間隔は Decision の REVIEW_INTERVALS）。
  class ReviewsController < ApplicationController
    before_action :authenticate!

    def index
      render json: current_user.decisions.due_for_review.in_review_order.limit(params.fetch(:limit, 10).to_i.clamp(1, 50))
    end

    # 回答を受け取り、最善手（または誤差の範囲で同等の手）を選べたかを返す。
    def update
      decision = current_user.decisions.find(params[:id])
      choice = decision.options.find { |o| o["id"] == params.require(:choice_id) }
      return render json: { error: "選択肢がありません" }, status: :unprocessable_content unless choice

      correct = decision.grade_for(choice) != "mistake"
      decision.record_review!(correct:)
      render json: { correct:, loss: decision.loss_of(choice), decision: }
    end
  end
end
