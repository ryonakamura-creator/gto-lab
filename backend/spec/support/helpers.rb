module ApiHelpers
  def json = JSON.parse(response.body)

  def auth_headers(user)
    { "Authorization" => "Bearer #{user.generate_token_for(:api)}" }
  end
end

RSpec.configure do |config|
  config.include ApiHelpers, type: :request
  config.include ActiveSupport::Testing::TimeHelpers
  config.include FactoryBot::Syntax::Methods
end
