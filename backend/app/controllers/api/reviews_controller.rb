module Api
  # 復習: 過去にミスした場面を、損失の大きい順にもう一度出題する。
  class ReviewsController < ApplicationController
    before_action :authenticate!

    def index
      render json: current_user.decisions.unreviewed_mistakes.limit(params.fetch(:limit, 10).to_i.clamp(1, 50))
    end

    # 回答を受け取り、最善手（または誤差の範囲で同等の手）を選べたかを返す。
    def update
      decision = current_user.decisions.find(params[:id])
      choice = decision.options.find { |o| o["id"] == params.require(:choice_id) }
      return render json: { error: "選択肢がありません" }, status: :unprocessable_content unless choice

      correct = decision.grade_for(choice) != "mistake"
      decision.update!(reviewed_at: Time.current, review_correct: correct)
      render json: { correct:, loss: decision.loss_of(choice), decision: }
    end
  end
end
