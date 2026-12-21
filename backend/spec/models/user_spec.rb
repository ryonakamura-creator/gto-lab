require "rails_helper"

RSpec.describe User do
  it "メールアドレスを正規化して一意にする" do
    create(:user, email: "Foo@Example.com ")
    dup = build(:user, email: "foo@example.com")
    expect(dup).not_to be_valid
    expect(User.last.email).to eq "foo@example.com"
  end

  it "パスワードは 8 文字以上" do
    expect(build(:user, password: "short")).not_to be_valid
  end

  it "トークンでユーザーを引けて、パスワード変更で無効になる" do
    user = create(:user)
    token = user.generate_token_for(:api)
    expect(User.find_by_token_for(:api, token)).to eq user
    user.update!(password: "newpassword456")
    expect(User.find_by_token_for(:api, token)).to be_nil
  end
end
