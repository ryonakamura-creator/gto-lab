module Api
  # AI コーチ: 保存した判断について、Claude に「なぜその手が最善か」を解説させる。
  # 解説は判断ごとに保存し、2 回目以降は保存したものを返す（同じ場面で何度も API を呼ばない）。
  class CoachesController < ApplicationController
    # 全ユーザーの合計で、24 時間に新しく作る解説の数。アカウントを増やされても料金が青天井にならないようにする。
    # サーバーは再起動でキャッシュが消えることがあるので、DB に保存した解説の数で数える。
    DAILY_LIMIT = 50

    before_action :authenticate!
    # 1 回ごとに API の料金がかかるので、1 人あたりの回数を制限する
    rate_limit to: 20, within: 1.hour, by: -> { current_user.id }, name: "user",
               with: -> { render json: { error: "AI コーチの利用回数の上限です。1 時間ほど待ってください" }, status: :too_many_requests }
    # 失敗した呼び出し（DB に残らない）にも料金がかかることがあるので、全体の回数も制限する
    rate_limit to: 30, within: 1.hour, by: -> { "all" }, name: "all",
               with: -> { render json: { error: "AI コーチが混み合っています。1 時間ほど待ってください" }, status: :too_many_requests }

    def create
      decision = current_user.decisions.find(params[:decision_id])
      return render json: decision.coach if decision.coach.present?

      unless Coach::Explainer.available?
        return render json: { error: "AI コーチは使えません（サーバーに ANTHROPIC_API_KEY が設定されていません）" },
                      status: :service_unavailable
      end

      if Decision.where(coached_at: 24.hours.ago..).count >= DAILY_LIMIT
        return render json: { error: "AI コーチの今日の利用上限に達しました。明日また試してください" }, status: :too_many_requests
      end

      result = Coach::Explainer.new.call(decision).to_h
      decision.update!(coach: result, coached_at: Time.current)
      render json: result
    rescue Anthropic::Errors::AuthenticationError => e
      coach_failed(e, "AI コーチの設定に問題があります（API キーを確認してください）", :service_unavailable)
    rescue Anthropic::Errors::RateLimitError => e
      coach_failed(e, "AI コーチが混み合っています。少し待ってから試してください", :too_many_requests)
    rescue Anthropic::Errors::APIError, Coach::Error => e # 接続エラー・タイムアウトも含む
      coach_failed(e, "AI コーチが応答できませんでした。時間をおいて試してください", :bad_gateway)
    end

    private

    def coach_failed(error, message, status)
      Rails.logger.warn("[coach] #{error.class}: #{error.message}")
      render json: { error: message }, status:
    end
  end
end
