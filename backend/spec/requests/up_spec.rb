require "rails_helper"

RSpec.describe "GET /up", type: :request do
  it "DB に触らずに応答する（声かけで DB の無料枠を減らさないため）" do
    queries = []
    count = ->(*, payload) { queries << payload[:sql] }
    ActiveSupport::Notifications.subscribed(count, "sql.active_record") { get "/up" }

    expect(response).to have_http_status(:ok)
    expect(queries).to be_empty
  end
end
