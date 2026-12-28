# 登録があるときだけ再設定のメールを送る。
# 登録の有無で返事の速さが変わると、誰が登録しているか外から調べられるので、探すところから裏で行う。
class ResetMailJob < ApplicationJob
  self.log_arguments = false # メールアドレスをログに残さない

  def perform(email)
    user = User.find_by(email:)
    ResetMail.deliver(user) if user
  rescue ResetMail::Error, SystemCallError, SocketError, Timeout::Error, OpenSSL::SSL::SSLError => e
    Rails.logger.error("[mail] 再設定のメールを送れませんでした: #{e.class} #{e.message}")
  end
end
