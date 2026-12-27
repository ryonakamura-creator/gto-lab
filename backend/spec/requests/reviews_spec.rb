require "rails_helper"

RSpec.describe "復習 API", type: :request do
  let(:user) { create(:user) }

  before { post "/api/hands", params: hand_payload, headers: auth_headers(user), as: :json }

  def mistake_id
    get "/api/reviews", headers: auth_headers(user)
    json.first["id"]
  end

  it "ミスした場面を復習し、正解するとその日の出題から外れる" do
    get "/api/reviews", headers: auth_headers(user)
    expect(json.size).to eq 1

    patch "/api/reviews/#{mistake_id}", params: { choice_id: "raise3x" }, headers: auth_headers(user), as: :json
    expect(json["correct"]).to be true
    get "/api/reviews", headers: auth_headers(user)
    expect(json).to be_empty
  end

  it "不正解なら損失を返し、正誤を記録する" do
    id = mistake_id
    patch "/api/reviews/#{id}", params: { choice_id: "fold" }, headers: auth_headers(user), as: :json
    expect(json["correct"]).to be false
    expect(json["loss"]).to eq 2.4
    expect(Decision.find(id).review_correct).to be false
  end

  it "対戦画面で「ほぼ最善」になる手（計算の誤差の範囲）は、復習でも正解にする" do
    noisy = [{ "id" => "fold", "label" => "フォールド", "ev" => 0, "stdErr" => 0 }, { "id" => "call", "label" => "コール", "ev" => 1.0, "stdErr" => 0.4 },
             { "id" => "raise", "label" => "レイズ", "ev" => 1.6, "stdErr" => 0.4 }]
    hand_record = create(:hand_record, user:)
    # 同じ手を対戦で選んでいれば「ほぼ最善」と評価される場面
    expect(create(:decision, hand_record:, options: noisy, chosen_id: "call").grade).to eq "close"

    decision = create(:decision, hand_record:, options: noisy, chosen_id: "fold")
    expect(decision.grade).to eq "mistake"
    patch "/api/reviews/#{decision.id}", params: { choice_id: "call" }, headers: auth_headers(user), as: :json
    expect(json["correct"]).to be true
    expect(json["loss"]).to eq 0.6
  end

  it "存在しない選択肢は 422 を返し、復習済みにしない" do
    id = mistake_id
    patch "/api/reviews/#{id}", params: { choice_id: "nonexistent" }, headers: auth_headers(user), as: :json
    expect(response).to have_http_status(:unprocessable_content)
    expect(Decision.find(id).reviewed_at).to be_nil
  end

  it "出題数は 1〜50 件に制限する" do
    create_list(:decision, 3, hand_record: create(:hand_record, user:), user:).each { |d| d.update!(grade: "mistake") }
    get "/api/reviews", params: { limit: 2 }, headers: auth_headers(user)
    expect(json.size).to eq 2
    get "/api/reviews", params: { limit: 0 }, headers: auth_headers(user)
    expect(json.size).to eq 1
  end

  describe "日をあけた再出題" do
    # 日本時間の 12/28 21:00
    let(:start) { Time.utc(2026, 12, 28, 12) }
    let!(:id) { user.decisions.find_by!(grade: "mistake").id }

    def due_ids
      get "/api/reviews", headers: auth_headers(user)
      json.pluck("id")
    end

    def answer(choice_id)
      patch "/api/reviews/#{id}", params: { choice_id: }, headers: auth_headers(user), as: :json
      json["decision"]
    end

    it "不正解なら翌日にまた出題する" do
      travel_to(start) do
        expect(answer("fold")).to include("next_review_on" => "2026-12-29", "correct_answers_left" => 3)
        expect(due_ids).to be_empty
      end
      # 日付は日本時間で変わる（UTC の 15:00 が日本の 0:00）
      travel_to(Time.utc(2026, 12, 28, 14, 59)) { expect(due_ids).to be_empty }
      travel_to(Time.utc(2026, 12, 28, 15, 0)) { expect(due_ids).to eq [id] }
    end

    it "続けて正解すると 3 日後、7 日後と間隔が空き、3 回目で卒業する" do
      travel_to(start) { expect(answer("raise3x")).to include("next_review_on" => "2026-12-31", "correct_answers_left" => 2) }
      travel_to(start + 2.days) { expect(due_ids).to be_empty }
      travel_to(start + 3.days) do
        expect(due_ids).to eq [id]
        expect(answer("raise3x")).to include("next_review_on" => "2027-01-07", "correct_answers_left" => 1)
      end
      travel_to(start + 10.days) do
        expect(due_ids).to eq [id]
        expect(answer("raise3x")).to include("next_review_on" => nil, "correct_answers_left" => 0)
      end
      travel_to(start + 25.days) { expect(due_ids).to be_empty }
    end

    it "途中で間違えると、連続正解は最初からになる" do
      travel_to(start) { answer("raise3x") }
      travel_to(start + 3.days) { expect(answer("fold")).to include("next_review_on" => "2027-01-01", "correct_answers_left" => 3) }
    end

    it "同じ日に 2 回送っても、正解は 1 回と数える" do
      travel_to(start) do
        answer("raise3x")
        expect(answer("raise3x")).to include("next_review_on" => "2026-12-31", "correct_answers_left" => 2)
        expect(json["correct"]).to be true
      end
    end

    it "出題日が来た問題を、損失の大きい新しいミスより先に出す" do
      travel_to(start) { answer("fold") }
      bigger = create(:decision, hand_record: create(:hand_record, user:), chosen_id: "allin")
      expect(bigger.ev_loss).to be > Decision.find(id).ev_loss
      travel_to(start + 1.day) { expect(due_ids).to eq [id, bigger.id] }
    end

    it "成績には、今日の問題数と、次に出題する日を返す" do
      travel_to(start) do
        answer("fold")
        get "/api/stats", headers: auth_headers(user)
        expect(json["summary"]).to include("due_reviews" => 0, "waiting_reviews" => 1, "next_review_on" => "2026-12-29")
      end
    end
  end

  it "他人の判断は復習できない" do
    decision = create(:decision)
    patch "/api/reviews/#{decision.id}", params: { choice_id: "fold" }, headers: auth_headers(user), as: :json
    expect(response).to have_http_status(:not_found)
  end
end
