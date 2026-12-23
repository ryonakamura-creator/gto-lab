class ApplicationController < ActionController::API
  include ActionController::HttpAuthentication::Token::ControllerMethods

  rescue_from ActiveRecord::RecordNotFound do
    render json: { error: "見つかりません" }, status: :not_found
  end
  rescue_from ActionController::ParameterMissing do |e|
    render json: { error: e.message }, status: :bad_request
  end

  private

  # Authorization: Bearer <token> を検証し、ログイン中のユーザーを返す。
  def current_user
    return @current_user if defined?(@current_user)

    @current_user = authenticate_with_http_token { |token, _| User.find_by_token_for(:api, token) }
  end

  def authenticate!
    render json: { error: "ログインが必要です" }, status: :unauthorized unless current_user
  end

  # 回数制限に使う、アクセス元の IP。
  # Render は Cloudflare を通して届くので、remote_ip だと途中のサーバーの IP になり、別の人と制限を共有するおそれがある。
  # CF-Connecting-IP は Cloudflare が書き込む値。ローカルなど、ヘッダーがない環境では remote_ip を使う。
  def client_ip
    request.headers["CF-Connecting-IP"].presence || request.remote_ip
  end

  def render_errors(record)
    render json: { error: record.errors.full_messages.to_sentence, details: record.errors }, status: :unprocessable_content
  end
end
