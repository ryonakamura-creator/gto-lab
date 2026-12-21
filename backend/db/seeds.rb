# 開発用のデモユーザー（ローカル専用。本番では使わない）
User.find_or_create_by!(email: "demo@example.com") do |u|
  u.name = "デモ"
  u.password = "demo-password"
end
