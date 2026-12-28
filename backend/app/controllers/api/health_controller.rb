module Api
  # フロントエンドがバックエンドの有無を判定するためのエンドポイント
  class HealthController < ApplicationController
    def show
      ActiveRecord::Base.connection.execute("SELECT 1")
      render json: { ok: true, rails: Rails.version, ruby: RUBY_VERSION, password_reset: ResetMail.available? }
    end
  end
end
