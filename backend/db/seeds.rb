# 開発用のデモユーザー。ローカル開発専用で、それ以外の環境では何もしない
# （db:prepare は新しい DB を作るときに seeds を実行するので、エラーにはせずスキップする）。
if Rails.env.development?
  User.find_or_create_by!(email: "demo@example.com") do |u|
    u.name = "デモ"
    u.password = "demo-password"
  end
end
