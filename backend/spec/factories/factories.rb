FactoryBot.define do
  factory :user do
    sequence(:email) { |n| "player#{n}@example.com" }
    name { "Player" }
    password { "password123" }
  end

  factory :hand_record do
    user
    stack_bb { 100 }
    net_bb { 2.5 }
    hero_button { true }
    hero_cards { "AhKd" }
    cpu_cards { "9c9d" }
    board { "Ts7h2c" }
    result { "win" }
    showdown { false }
  end

  factory :decision do
    hand_record
    user { hand_record.user }
    street { 1 }
    board { "Ts7h2c" }
    hole_cards { "AhKd" }
    hero_button { false }
    pot_bb { 5 }
    to_call_bb { 3.3 }
    chosen_id { "call" }
    chosen_label { "コール 3.3bb" }
    options do
      [
        { "id" => "fold", "label" => "フォールド", "ev" => 0, "stdErr" => 0 },
        { "id" => "call", "label" => "コール 3.3bb", "ev" => -1.2, "stdErr" => 0.2 },
        { "id" => "allin", "label" => "オールイン", "ev" => -6.0, "stdErr" => 0.4 }
      ]
    end
  end
end
