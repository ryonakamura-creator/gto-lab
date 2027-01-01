# This file is auto-generated from the current state of the database. Instead
# of editing this file, please use the migrations feature of Active Record to
# incrementally modify your database, and then regenerate this schema definition.
#
# This file is the source Rails uses to define your schema when running `bin/rails
# db:schema:load`. When creating a new database, `bin/rails db:schema:load` tends to
# be faster and is potentially less error prone than running all of your
# migrations from scratch. Old migrations may fail to apply correctly if those
# migrations use external dependencies or application code.
#
# It's strongly recommended that you check this file into your version control system.

ActiveRecord::Schema[8.0].define(version: 2027_01_01_000001) do
  # These are extensions that must be enabled in order to support this database
  enable_extension "pg_catalog.plpgsql"

  create_table "coach_usages", force: :cascade do |t|
    t.datetime "used_at", null: false
    t.index ["used_at"], name: "index_coach_usages_on_used_at"
  end

  create_table "decisions", force: :cascade do |t|
    t.bigint "hand_record_id", null: false
    t.bigint "user_id", null: false
    t.integer "street", null: false
    t.string "board", default: "", null: false
    t.string "hole_cards", null: false
    t.boolean "hero_button", null: false
    t.decimal "pot_bb", precision: 8, scale: 2, null: false
    t.decimal "to_call_bb", precision: 8, scale: 2, default: "0.0", null: false
    t.string "chosen_id", null: false
    t.string "chosen_label", null: false
    t.string "best_id", null: false
    t.string "best_label", null: false
    t.decimal "chosen_ev", precision: 10, scale: 3, null: false
    t.decimal "best_ev", precision: 10, scale: 3, null: false
    t.decimal "ev_loss", precision: 10, scale: 3, null: false
    t.float "equity"
    t.float "pot_odds"
    t.jsonb "options", default: [], null: false
    t.string "spot_type", null: false
    t.string "grade", null: false
    t.datetime "reviewed_at"
    t.boolean "review_correct"
    t.datetime "created_at", null: false
    t.datetime "updated_at", null: false
    t.integer "players_in_hand", default: 2, null: false
    t.string "position"
    t.integer "raises_before"
    t.jsonb "coach"
    t.datetime "coached_at"
    t.integer "review_streak", default: 0, null: false
    t.date "next_review_on"
    t.index ["hand_record_id"], name: "index_decisions_on_hand_record_id"
    t.index ["user_id", "next_review_on"], name: "index_decisions_on_review_schedule", where: "((grade)::text = 'mistake'::text)"
    t.index ["user_id", "spot_type"], name: "index_decisions_on_user_id_and_spot_type"
    t.index ["user_id"], name: "index_decisions_on_user_id"
  end

  create_table "hand_records", force: :cascade do |t|
    t.bigint "user_id", null: false
    t.decimal "stack_bb", precision: 8, scale: 2, null: false
    t.decimal "net_bb", precision: 8, scale: 2, null: false
    t.boolean "hero_button", null: false
    t.string "hero_cards", null: false
    t.string "cpu_cards"
    t.string "board", default: "", null: false
    t.string "result", null: false
    t.boolean "showdown", default: false, null: false
    t.jsonb "log", default: [], null: false
    t.datetime "played_at", null: false
    t.datetime "created_at", null: false
    t.datetime "updated_at", null: false
    t.integer "players", default: 2, null: false
    t.string "hero_position"
    t.string "client_key"
    t.index ["user_id", "client_key"], name: "index_hand_records_on_user_id_and_client_key", unique: true
    t.index ["user_id", "played_at"], name: "index_hand_records_on_user_id_and_played_at"
    t.index ["user_id"], name: "index_hand_records_on_user_id"
  end

  create_table "users", force: :cascade do |t|
    t.string "email", null: false
    t.string "name", null: false
    t.string "password_digest", null: false
    t.datetime "created_at", null: false
    t.datetime "updated_at", null: false
    t.index ["email"], name: "index_users_on_email", unique: true
  end

  create_table "visit_counts", force: :cascade do |t|
    t.date "day", null: false
    t.string "event", null: false
    t.integer "people", default: 0, null: false
    t.integer "first_in_week", default: 0, null: false
    t.integer "repeaters", default: 0, null: false
    t.index ["day", "event"], name: "index_visit_counts_on_day_and_event", unique: true
  end

  add_foreign_key "decisions", "hand_records", on_delete: :cascade
  add_foreign_key "decisions", "users"
  add_foreign_key "hand_records", "users"
end
