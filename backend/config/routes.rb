Rails.application.routes.draw do
  # サーバーが動いているかだけを返す（DB は使わない）。止まらないように声をかける keep-awake.yml が使う
  get "up", to: "rails/health#show"

  namespace :api do
    get "health", to: "health#show"
    post "signup", to: "users#create"
    post "login", to: "sessions#create"
    get "me", to: "users#me"
    post "me/deletion", to: "users#destroy" # 退会。パスワードを本文で送るので DELETE にしない
    resource :password_reset, path: "password_resets", only: %i[create update]
    resources :hands, only: %i[index create]
    get "stats", to: "stats#show"
    resources :visits, only: %i[index create]
    resources :reviews, only: %i[index update]
    resources :decisions, only: [] do
      resource :coach, only: :create
    end
  end
end
