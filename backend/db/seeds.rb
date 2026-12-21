# 開発用のデモユーザー。ローカル開発専用で、本番環境では実行しない。
abort "seeds は development 環境専用です" unless Rails.env.development?

User.find_or_create_by!(email: "demo@example.com") do |u|
  u.name = "デモ"
  u.password = "demo-password"
end
