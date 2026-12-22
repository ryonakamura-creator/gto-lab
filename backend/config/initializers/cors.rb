# CORS（別オリジンからのリクエストの許可）
#
# 開発時と Codespaces では、フロントエンドは Vite のプロキシ経由で API を呼ぶので同じオリジンになり、CORS は要らない。
# 公開版は画面が GitHub Pages、API が Render と別ドメインになるので、FRONTEND_ORIGIN に書いたオリジン 1 つだけを許可する。
# origins "*" のように広く許可すると、悪意のあるサイトからも API を叩けてしまうので使わない。
# 認証は Cookie ではなく Authorization ヘッダーのトークンなので、credentials は許可しない。
if (origin = ENV["FRONTEND_ORIGIN"].presence)
  Rails.application.config.middleware.insert_before 0, Rack::Cors do
    allow do
      origins origin
      resource "/api/*", headers: %w[Authorization Content-Type Accept], methods: %i[get post patch options], max_age: 600
    end
  end
end
